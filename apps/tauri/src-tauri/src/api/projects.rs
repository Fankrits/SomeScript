//! Endpoints behind the Library screen. These have no equivalent in apps/editor: the cloud
//! product does this in apps/web server actions (app/dashboard/actions.ts) against Postgres,
//! while here a project is just a folder (see library.rs).

use super::{
    ApiState,
    compile::stream_response,
    files::{attachment, bytes_response},
    meta, str_field,
};
use crate::{
    config,
    error::{ApiError, ApiResult, Os, blocking},
    library::{self, Library, RootSource},
    storage::{self, Project, copy_recursive},
    tex, zipio,
};
use axum::{
    Json,
    extract::{Multipart, Query, State},
    http::{StatusCode, header},
    response::Response,
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs, io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

/// (id, name, description). `id` is the folder under `src-tauri/templates/`.
const TEMPLATES: &[(&str, &str, &str)] = &[
    (
        "starter",
        "Starter",
        "A ready-to-compile article with English and Thai fonts set up.",
    ),
    ("blank", "Blank", "A minimal article to start from scratch."),
];

pub async fn list(State(s): State<ApiState>) -> ApiResult<Json<Value>> {
    let library = s.library.clone();
    // The Library screen shows this message with a "Choose another folder" button, so name the
    // folder and the reason (an unplugged drive, a moved folder) instead of a generic 500.
    let projects = blocking(move || {
        let root = library.root();
        // The app's own default folder is made when it is first looked at (it used to be made at
        // launch); one the user chose is not recreated, so a moved folder is reported, not replaced.
        if library.source().creates_on_demand() {
            library.ensure_root()?;
        }
        library
            .list()
            .map_err(|e| ApiError::io_at("Can't read the library folder", &root, &e))
    })
    .await?;
    Ok(Json(json!({ "projects": projects })))
}

pub async fn templates() -> Json<Value> {
    let list: Vec<_> = TEMPLATES
        .iter()
        .map(
            |(id, name, description)| json!({ "id": id, "name": name, "description": description }),
        )
        .collect();
    Json(json!({ "templates": list }))
}

/// Copies a bundled template into a freshly created project folder.
fn seed(templates_dir: &Path, template: &str, dest: &Path) -> ApiResult<()> {
    let known = TEMPLATES.iter().any(|(id, ..)| *id == template);
    let src = templates_dir.join(template);
    if !known || !src.is_dir() {
        return Err(ApiError::bad_request("Unknown template"));
    }
    copy_recursive(&src, dest)
        .map_err(|e| ApiError::io_at("Couldn't copy the template into the new project", dest, &e))
}

pub async fn create(State(s): State<ApiState>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let name = str_field(&body, "name").unwrap_or_default();
    let template = str_field(&body, "template").unwrap_or_else(|| "starter".to_owned());
    let (library, templates_dir) = (s.library.clone(), s.templates_dir.clone());
    let id = blocking(move || {
        // Validate the template before creating anything, so a bad request leaves no folder behind.
        if !TEMPLATES.iter().any(|(id, ..)| *id == template) {
            return Err(ApiError::bad_request("Unknown template"));
        }
        let id = library.create(&name)?;
        let dir = library.root().join(&id);
        // Whatever fails after the folder exists, it must not be left behind half-built.
        let built = (|| -> ApiResult<()> {
            seed(&templates_dir, &template, &dir)?;
            let project = Project::open(dir.clone())
                .map_err(|e| ApiError::io_at("Couldn't open the new project", &dir, &e))?;
            meta::write_initial_prefs(&project, "main.tex")?;
            project.touch();
            Ok(())
        })();
        if let Err(e) = built {
            let _ = fs::remove_dir_all(&dir);
            return Err(e);
        }
        Ok(id)
    })
    .await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn rename(State(s): State<ApiState>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let (id, name) = (
        str_field(&body, "id").unwrap_or_default(),
        str_field(&body, "name").unwrap_or_default(),
    );
    let library = s.library.clone();
    let id = blocking(move || library.rename(&id, &name)).await?;
    Ok(Json(json!({ "id": id })))
}

/// Moves to the trash; nothing is deleted until the trash is purged.
pub async fn delete(State(s): State<ApiState>, Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    let id = str_field(&body, "id").unwrap_or_default();
    let library = s.library.clone();
    blocking(move || library.trash(&id)).await?;
    Ok(Json(json!({ "success": true })))
}

pub async fn trash_list(State(s): State<ApiState>) -> ApiResult<Json<Value>> {
    let library = s.library.clone();
    let items = blocking(move || {
        library.purge_expired(SystemTime::now());
        Ok(library.list_trash()?)
    })
    .await?;
    Ok(Json(json!({ "items": items })))
}

pub async fn trash_restore(
    State(s): State<ApiState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let id = str_field(&body, "id").unwrap_or_default();
    let library = s.library.clone();
    let id = blocking(move || library.restore(&id)).await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn trash_purge(
    State(s): State<ApiState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let id = str_field(&body, "id").unwrap_or_default();
    let library = s.library.clone();
    blocking(move || library.purge(&id)).await?;
    Ok(Json(json!({ "success": true })))
}

pub async fn import(State(s): State<ApiState>, mut form: Multipart) -> ApiResult<Json<Value>> {
    let mut name = String::new();
    let mut file: Option<(String, Vec<u8>)> = None;
    let err =
        |e: axum::extract::multipart::MultipartError| ApiError::new(e.status(), e.body_text());
    while let Some(field) = form.next_field().await.map_err(err)? {
        match field.name().unwrap_or_default() {
            "name" => name = field.text().await.map_err(err)?,
            "file" => {
                let filename = field.file_name().unwrap_or_default().to_owned();
                file = Some((filename, field.bytes().await.map_err(err)?.to_vec()));
            }
            _ => {}
        }
    }
    let Some((filename, bytes)) = file.filter(|(_, b)| !b.is_empty()) else {
        return Err(ApiError::bad_request("ZIP file is required"));
    };
    // The project takes the typed name, else the zip's own name ("thesis.zip" -> "thesis").
    let wanted = if name.trim().is_empty() {
        filename
            .strip_suffix(".zip")
            .or(filename.strip_suffix(".ZIP"))
            .unwrap_or(&filename)
            .to_owned()
    } else {
        name
    };

    let library = s.library.clone();
    let id = blocking(move || {
        let id = library.create(if wanted.trim().is_empty() {
            "Imported project"
        } else {
            &wanted
        })?;
        let dir = library.root().join(&id);
        let result = Project::open(dir.clone())
            .map_err(ApiError::from)
            .and_then(|project| {
                zipio::import_zip(&project, &bytes)?;
                meta::open_main_file_initially(&project)
            });
        if let Err(e) = result {
            let _ = fs::remove_dir_all(&dir); // never leave a half-imported project behind
            return Err(e);
        }
        Ok(id)
    })
    .await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn export(
    State(s): State<ApiState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    let project = s.library.project(q.get("id").map(String::as_str))?;
    let filename = format!("{}.zip", q["id"]);
    let bytes = blocking(move || zipio::export_zip(&project)).await?;
    Ok(bytes_response(
        bytes,
        &[
            (header::CONTENT_TYPE, "application/zip".into()),
            (header::CONTENT_DISPOSITION, attachment(&filename)),
        ],
    ))
}

/// `GET /api/project/export?projectId=&type=pdf|zip`: the editor's export route, served here so the
/// editor's Project Files menu works on desktop. Mirrors apps/editor/app/api/project/export/route.ts.
pub async fn project_export(
    State(s): State<ApiState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    let id = q.get("projectId").map(String::as_str);
    let project = s.library.project(id)?;
    let name = id.unwrap_or_default().to_owned();
    match q.get("type").map(String::as_str) {
        Some("zip") => {
            let bytes = blocking(move || zipio::export_zip(&project)).await?;
            let filename = export_filename(&name, "zip");
            Ok(bytes_response(
                bytes,
                &[
                    (header::CONTENT_TYPE, "application/zip".into()),
                    (header::CONTENT_DISPOSITION, attachment(&filename)),
                ],
            ))
        }
        Some("pdf") => {
            // Always a fresh build: a cached PDF may be older than the user's last edit.
            let rx = tex::start_compile(s.tex.clone(), &project, "main.tex")?;
            let log = collect_log(rx).await;
            if !log.contains("[SUCCESS]") {
                return Err(ApiError::new(StatusCode::UNPROCESSABLE_ENTITY, log));
            }
            let pdf = project.read_bytes(".preview-cache/main.pdf").map_err(|_| {
                ApiError::not_found(
                    "PDF preview file not found. Please compile the project first in the editor.",
                )
            })?;
            let filename = export_filename(&name, "pdf");
            Ok(bytes_response(
                pdf,
                &[
                    (header::CONTENT_TYPE, "application/pdf".into()),
                    (header::CONTENT_DISPOSITION, attachment(&filename)),
                ],
            ))
        }
        _ => Err(ApiError::bad_request("Invalid type parameter")),
    }
}

async fn collect_log(mut rx: tokio::sync::mpsc::Receiver<axum::body::Bytes>) -> String {
    let mut log = Vec::new();
    while let Some(chunk) = rx.recv().await {
        log.extend_from_slice(&chunk);
    }
    String::from_utf8_lossy(&log).into_owned()
}

/// `<name>_<UTC stamp>.<ext>` with the characters the browser or a filesystem would choke on
/// replaced, as apps/editor's `exportFilename` does. The stamp is `YYYY-MM-DD_HH-MM-SS`.
fn export_filename(name: &str, ext: &str) -> String {
    let mut safe = String::new();
    let mut in_bad_run = false;
    for c in name.chars() {
        if c.is_ascii_alphanumeric() || " _.-".contains(c) {
            safe.push(c);
            in_bad_run = false;
        } else if !in_bad_run {
            safe.push('-');
            in_bad_run = true;
        }
    }
    let safe = safe.trim();
    let safe = if safe.is_empty() { "project" } else { safe };
    format!("{safe}_{}.{ext}", utc_stamp(SystemTime::now()))
}

/// `YYYY-MM-DD_HH-MM-SS` in UTC. Civil-date conversion from days since the epoch (Howard
/// Hinnant's algorithm), so no date crate is needed for one filename.
fn utc_stamp(now: SystemTime) -> String {
    let secs = now
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}_{:02}-{:02}-{:02}",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// `POST /api/project/clone {projectId}`: copies a project into a new folder named
/// `<name> (copy)`. Mirrors the cloud duplicate (apps/web duplicateProject + the editor copy):
/// the project's files come across, but build output, dependency folders and per-user state
/// (chat history, editor prefs) stay behind. Only the project settings and tasks carry over.
pub async fn project_clone(
    State(s): State<ApiState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let id = str_field(&body, "projectId").unwrap_or_default();
    let source = s.library.project(Some(&id))?;
    let library = s.library.clone();
    let new_id = blocking(move || duplicate_project(&library, &source, &id)).await?;
    Ok(Json(json!({ "id": new_id })))
}

fn duplicate_project(library: &Library, source: &Project, source_id: &str) -> ApiResult<String> {
    let new_id = library.create(&format!("{source_id} (copy)"))?;
    let dest = library.root().join(&new_id);
    // Whatever fails after the folder exists, it must not be left behind half-copied.
    if let Err(e) = copy_for_duplicate(source.root(), &dest) {
        let _ = fs::remove_dir_all(&dest);
        return Err(ApiError::io_at("Couldn't copy the project", &dest, &e));
    }
    Project::open(dest.clone())
        .map_err(|e| ApiError::io_at("Couldn't open the new project", &dest, &e))?
        .touch();
    Ok(new_id)
}

fn copy_for_duplicate(src: &Path, dst: &Path) -> io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        if storage::is_excluded(&entry.file_name().to_string_lossy()) {
            continue;
        }
        copy_recursive(&entry.path(), &dst.join(entry.file_name()))?;
    }
    for rel in [meta::SETTINGS_PATH, meta::TASKS_PATH] {
        let from = src.join(rel);
        if from.is_file() {
            let to = dst.join(rel);
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

/// Where the library is, and whether first-run setup is done. Worked out from the config and the
/// environment alone: it must not touch the library folder, so the first-run screen can decide
/// what to show before the OS has been asked for access to anything.
fn settings_json(s: &ApiState) -> Value {
    let saved = s
        .config_path
        .as_deref()
        .map(config::load)
        .unwrap_or_default();
    let source = s.library.source();
    // A saved folder (0.1.0/0.1.1 stored one when the user changed it) or an explicit override
    // means setup has no question left to ask.
    let onboarded = saved.onboarded || saved.library_path.is_some() || source == RootSource::Env;
    json!({
        "libraryPath": s.library.root(),
        "source": source,
        "onboarded": onboarded,
        "defaultLibraryPath": s.default_library,
        // Where somescript.log is (`Show log file` in Settings); a path, not a read of the disk.
        "logFile": s.log_dir.as_ref().map(|d| d.join("somescript.log")),
        "autoUpdate": saved.auto_update,
        "lastUpdateCheck": saved.last_update_check,
    })
}

pub async fn settings_get(State(s): State<ApiState>) -> Json<Value> {
    Json(settings_json(&s))
}

/// `{ libraryPath?, onboarded?, autoUpdate?, lastUpdateCheck? }`: sets the folder (created if missing, and proven writable) and/or
/// marks first-run setup done, or updates updater preferences. Answers like `GET /api/settings`.
pub async fn settings_post(
    State(s): State<ApiState>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let path = match body.get("libraryPath") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_str()
                .map(std::path::PathBuf::from)
                .filter(|p| p.is_absolute())
                .ok_or_else(|| ApiError::bad_request("libraryPath must be an absolute path"))?,
        ),
    };
    let onboarded = match body.get("onboarded") {
        None | Some(Value::Null) => None,
        Some(Value::Bool(b)) => Some(*b),
        Some(_) => return Err(ApiError::bad_request("onboarded must be a boolean")),
    };
    let auto_update = match body.get("autoUpdate") {
        None | Some(Value::Null) => None,
        Some(Value::Bool(b)) => Some(*b),
        Some(_) => return Err(ApiError::bad_request("autoUpdate must be a boolean")),
    };
    let last_update_check = match body.get("lastUpdateCheck") {
        None | Some(Value::Null) => None,
        Some(v) => {
            let n = v.as_u64().ok_or_else(|| {
                ApiError::bad_request("lastUpdateCheck must be a non-negative integer")
            })?;
            Some(n)
        }
    };
    if path.is_none() && onboarded.is_none() && auto_update.is_none() && last_update_check.is_none()
    {
        return Err(ApiError::bad_request(
            "Nothing to change: send libraryPath, onboarded, autoUpdate, and/or lastUpdateCheck",
        ));
    }
    let state = s.clone();
    blocking(move || {
        if let Some(path) = path {
            fs::create_dir_all(&path)
                .map_err(|e| ApiError::io_at("Couldn't use that folder", &path, &e))?;
            let root = dunce::canonicalize(&path)
                .map_err(|e| ApiError::io_at("Couldn't use that folder", &path, &e))?;
            // Existing is not enough: a folder the OS lets us see but not write to (Windows'
            // Controlled folder access, macOS privacy) must be refused here, not on first save.
            library::probe_writable(&root)
                .map_err(|e| ApiError::io_at("Can't save files in that folder", &root, &e))?;
            if let Some(config_path) = &state.config_path {
                config::update(config_path, |c| c.library_path = Some(root.clone()))
                    .map_err(|e| ApiError::io_at("Couldn't save your settings", config_path, &e))?;
            }
            state.library.set_root(root, RootSource::Saved);
            state.library.purge_expired(SystemTime::now());
        }
        let has_updates =
            onboarded.is_some() || auto_update.is_some() || last_update_check.is_some();
        if let (true, Some(config_path)) = (has_updates, &state.config_path) {
            config::update(config_path, |c| {
                if let Some(done) = onboarded {
                    c.onboarded = done;
                }
                if let Some(auto) = auto_update {
                    c.auto_update = auto;
                }
                if let Some(ts) = last_update_check {
                    c.last_update_check = Some(ts);
                }
            })
            .map_err(|e| ApiError::io_at("Couldn't save your settings", config_path, &e))?;
        }
        Ok(())
    })
    .await?;
    Ok(Json(settings_json(&s)))
}

/// `?path=<absolute folder>`: can it be used as the library? Setup and Settings call this while the
/// user types or browses, before anything is saved. Creates nothing (see `library::check_folder`).
pub async fn library_check(
    State(s): State<ApiState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let path = q
        .get("path")
        .map(|p| std::path::PathBuf::from(p.trim()))
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| ApiError::bad_request("path is required"))?;
    let candidates = s.alternatives.clone();
    let check = blocking(move || {
        Ok(library::check_with_alternatives(
            &path,
            &candidates,
            Os::CURRENT,
        ))
    })
    .await?;
    Ok(Json(
        serde_json::to_value(check).map_err(ApiError::internal)?,
    ))
}

/// `?name=<what the user typed>`: the folder it will get, for the preview under the name field.
pub async fn folder_name(
    State(s): State<ApiState>,
    Query(q): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let name = q.get("name").cloned().unwrap_or_default();
    let library = s.library.clone();
    let id = blocking(move || Ok(library.unique_name(&name, None))).await?;
    // "changed" = what lands on disk differs from what was typed (illegal characters, a number
    // added because the name is taken), which is what the preview is there to explain.
    let changed = id != q.get("name").map_or("", |n| n.trim());
    Ok(Json(json!({ "id": id, "changed": changed })))
}

/// Compiles a small document that pulls in the usual packages, so the TeX files they need
/// are cached and later compiles work without a connection. Streams like /api/compile.
pub async fn prepare_offline(State(s): State<ApiState>) -> ApiResult<Response> {
    let tex = s.tex.clone();
    let rx = blocking(move || {
        let dir = std::env::temp_dir().join("somescript-warmup");
        fs::create_dir_all(&dir)?;
        let project = Project::open(dir)?;
        project.write("warmup.tex", WARMUP_DOC.as_bytes())?;
        tex::start_compile(tex, &project, "warmup.tex")
    })
    .await?;
    Ok(stream_response(rx))
}

// Same package list the cloud compiler warms its image with (apps/compiler/Dockerfile), plus
// what the Starter template loads.
const WARMUP_DOC: &str = r"\documentclass{article}
\usepackage{amsmath,amssymb,graphicx,hyperref,geometry,booktabs,microtype}
\usepackage{fontspec,polyglossia,ucharclasses,xcolor,enumitem}
\begin{document}
Warming the package cache.
\end{document}
";

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn export_names_are_safe_and_stamped_like_the_editor() {
        let name = export_filename("My Paper: final!!", "pdf");
        assert!(name.starts_with("My Paper- final-_"), "{name}");
        assert!(name.ends_with(".pdf"), "{name}");
        assert_eq!(name.len(), "My Paper- final-".len() + 1 + 19 + 4, "{name}");
        assert!(export_filename("   ", "zip").starts_with("project_"));
    }

    #[test]
    fn utc_stamp_is_utc_and_handles_leap_days() {
        assert_eq!(
            utc_stamp(UNIX_EPOCH + Duration::from_secs(1_700_000_000)),
            "2023-11-14_22-13-20"
        );
        assert_eq!(
            utc_stamp(UNIX_EPOCH + Duration::from_secs(1_709_210_096)),
            "2024-02-29_12-34-56"
        );
        assert_eq!(utc_stamp(UNIX_EPOCH), "1970-01-01_00-00-00");
    }
}
