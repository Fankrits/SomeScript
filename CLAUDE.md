# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**SomeScript** is a LaTeX editing platform with four integrated surfaces:
- **`apps/web/`** — public marketing site, Clerk auth shell, workspace dashboard, project management
- **`apps/editor/`** — core LaTeX editor with CodeMirror, PDF preview, file tree, search, embedded Eve AI assistant
- **`apps/compiler/`** — standalone Bun service that runs Tectonic and returns compiled PDFs/logs
- **`apps/tauri/`** — free, local desktop app (Tauri v2): reuses the editor's UI source and re-implements its `/api/*` contract in Rust. See [apps/tauri/README.md](apps/tauri/README.md)

This is a Bun-managed Turbo monorepo. The root workspace is intentionally small; each app has its own `package.json` and dev scripts.

For high-level architecture, request flow, and storage model, see [OpenWiki architecture overview](openwiki/architecture.md).

## Implementation Policy: Find the Official Source First

Before writing custom logic for any non-trivial feature (parsers, protocol handling, format encoders/decoders, algorithms with a spec), search for the official/upstream open-source implementation and port or vendor it instead of hand-rolling it. Precedent: SyncTeX was originally a ~50-line hand-rolled `.synctex.gz` parser in `apps/compiler/index.ts`; it was replaced with the official `synctex` CLI (github.com/jlaurens/synctex, the same one TeX Live ships), built via `apps/compiler/scripts/build-synctex.sh` into `apps/compiler/bin/synctex`.

Checklist for new implementation work:
1. **Identify the spec/format/protocol involved** (e.g., SyncTeX, PDF, BibTeX, LaTeX macro expansion, S3 multipart, etc.).
2. **Search for the canonical open-source project** — the reference implementation, the tool the ecosystem actually uses (check what TeX Live / the relevant ecosystem ships), or a well-maintained library already solving it. Prefer the same engine already in this repo's dependency tree (Tectonic, embedpdf, etc.) over a new one.
3. **Prefer porting/vendoring/shelling out to that source** over writing a parser or algorithm from scratch. A small build script (see `apps/compiler/scripts/build-synctex.sh`) that compiles or vendors the upstream tool is preferable to reimplementing its logic.
4. **Only write custom code** when no suitable official implementation exists, or the official one is impractical to vendor (license, size, missing platform support) — and say so explicitly rather than silently reinventing it.
5. Document the upstream source (repo URL, version/commit) next to the vendoring code so it can be updated later.

This applies to every app in the monorepo, not just the compiler — e.g. LaTeX-adjacent parsing in the editor, citation/bibliography handling, PDF text extraction, etc.

## Critical Scope and Constraints

### You (Workspace Developer)
- **Scope**: Edit the monorepo code itself (`apps/editor/`, `apps/compiler/`, `apps/web/`).
- **Rule**: Never edit `apps/editor/my-new-project/` (the LaTeX sandbox) unless explicitly requested for verification or template defaults.
- **Next.js 16 Breaking Changes**: Read `node_modules/next/dist/docs/` before writing Next.js code. Middleware is now `proxy.ts`, not `middleware.ts`. Clerk middleware must include `'/__clerk/(.*)'` matcher.
- **Type Safety**: Always run `cd apps/editor && bun x tsc --noEmit` after editing Next.js pages or components.

### Embedded Eve Agent (apps/editor/agent/)
- **Scope**: LaTeX projects only; never explains monorepo structure to users.
- **Path Safety**: Always use `getProjectPath()` from `apps/editor/lib/project.ts` to prevent directory traversal.
- **UI Runtime**: Uses `@assistant-ui/react` with `useExternalStoreRuntime` — **branching is NOT supported**. Never re-add `<BranchPicker />`.

## Architecture Highlights

### Storage Abstraction
`apps/editor/lib/storage.ts` provides a unified interface for local filesystem and S3 storage. File paths are project-relative; directory traversal is guarded. The file tree excludes `node_modules`, `.git`, `.next`, `.eve`, `.workflow-data`.

### Project Path Resolution
`apps/editor/lib/project.ts` stores the current project path in a temp file. Falls back to local `my-new-project` if none selected. Project id is derived from the `projects/` segment in the path, or defaults to `default`.

### Compilation Flow
1. Editor calls `apps/editor/app/api/compile/route.ts`
2. Which proxies to `apps/compiler/index.ts` (port 3001)
3. Compiler spawns Tectonic, caches results, returns logs and base64 PDF

### Eve Assistant
- Defined in `apps/editor/components/chat/eve-thread.tsx`
- Tool renderers in `apps/editor/components/assistant-ui/eve-tool-calls.tsx`
- HITL tools (e.g., `ask_question`) map to `<HitlCard />` via `apps/editor/hooks/use-eve-runtime.ts`

## Commands

**From repo root (unless noted):**

- `bun install` — install workspace deps
- `bun dev` — runs `apps/web` (:3000) and `apps/editor` (:3002) via Turbo; compiler must be run separately
- `bun build` / `bun lint` — Turbo-orchestrated build/lint across `apps/web` and `apps/editor`

**Type-checking and testing (REQUIRED for changes to Next.js pages/components):**

- `cd apps/editor && bun x tsc --noEmit` — type-check after editing editor pages/components (`bun run typecheck` runs Bun 1.5's built-in `bun check` instead: same errors, faster, for the quick loop; CI keeps `tsc`)
- `cd apps/web && bun test` — run Bun tests; single file: `bun test components/hero-mockup.test.ts`
  - Note: `*.test.ts` files are excluded from `tsc` (see `apps/web/tsconfig.json`), so type-check and test separately

**Compiler service (separate process, port 3001):**

- `cd apps/compiler && bun --watch index.ts` (dev with auto-reload)
- `cd apps/compiler && bun index.ts` (start; requires `tectonic` on PATH)
- Health check: `curl http://localhost:3001/health`

**Editor app dev (if running in isolation):**

- `cd apps/editor && bun dev` — runs on port 3002

## Key Dependencies and Patterns

### UI Components
- **Editor**: CodeMirror 6 with custom LaTeX syntax highlight (`codemirror-lang-latex`)
- **PDF/Image Viewers**: `@embedpdf/react-pdf-viewer`
- **Chat/Assistant**: `@assistant-ui/react` with custom Eve runtime adapter
- **Base UI**: `@base-ui/react` for unstyled primitives; styled via Tailwind

### Storage and Auth
- **File Storage**: S3 via `@aws-sdk/client-s3` or local filesystem
- **Database**: Drizzle ORM (used in `apps/web/` for workspace/project metadata)
- **Auth**: Clerk (`@clerk/nextjs`); middleware in `apps/web/proxy.ts`

### Search and Compile
- **Search API**: `apps/editor/app/api/search/route.ts` — searches non-binary files with regex/case/word-boundary filters
- **Compile API**: `apps/editor/app/api/compile/route.ts` — proxies to compiler service; supports local and upload modes
- **File Serving**: `apps/editor/app/api/files/route.ts` — returns binary PDFs/images directly; text as JSON

## Common Tasks

**Adding UI to the editor:**
1. Add component to `apps/editor/components/`
2. Import in `apps/editor/app/page.tsx` (main editor layout)
3. Type-check: `cd apps/editor && bun x tsc --noEmit`
4. Run: `bun dev` (starts both apps)

**Modifying storage behavior:**
1. Update `apps/editor/lib/storage.ts` (storage abstraction)
2. Storage is used by file-serving, search, compile, and Eve tools
3. Changes affect both local dev and S3 paths

**Adding Eve tools:**
1. Define tool in `apps/editor/agent/` (e.g., `write-file.ts`)
2. Add renderer in `apps/editor/components/assistant-ui/eve-tool-calls.tsx` if needed
3. Update Eve system prompt in the runtime

**Updating compiler behavior:**
1. Edit `apps/compiler/index.ts`
2. Restart compiler service: `cd apps/compiler && bun index.ts`
3. Test via `POST http://localhost:3001/compile` or through editor UI

## Desktop app (apps/tauri)

A free, offline-first desktop build. **No auth or collaboration.** AI is bring-your-own-key: the user adds providers (any OpenAI-compatible or Anthropic endpoint) in the app's global Settings screen.

- **The editor UI is not forked.** `apps/tauri/vite.config.ts` aliases `@/` to `apps/editor` and stubs `next/*`, Clerk, Sentry, analytics and the Eve chat in `apps/tauri/src/shims/`. Do not add desktop-only branches to `apps/editor`.
- **The Rust server (`apps/tauri/src-tauri/src/api/`) re-implements the editor's `/api/*` routes.** Each file names the Next route it ports; keep response shapes identical. When you add a Next/Clerk import or an `/api` call to the editor's *client* code, give it a shim or a Rust route. `cd apps/tauri && bun run web:build && bun test` fails and names the path if you forget.
- Keep the aliases in `vite.config.ts` and `tsconfig.json` `paths` in sync. `cd apps/tauri && bun run typecheck` type-checks the editor source too.
- Projects are folders under the user's library; there is no database. Never edit anything under a user's library from tests; use `SOMESCRIPT_LIBRARY` with a temp dir.
- **The AI assistant runs in Rust** (`src-tauri/src/ai/`, routes in `api/ai.rs`; the UI is `apps/tauri/src/chat/` and `src/settings/`). The webview never calls a model and never sees an API key: keys live in `ai.json` in the app config dir, responses only carry `hasKey` and the last four characters, and provider errors are redacted. Don't add a route or a UI path that returns a key. Chat history is per project in `.somescript/chat/`, served by `/api/chat/*` (not `/api/eve/*`: the drift guard fails the build if cloud-only paths reach the bundle).
- **The library folder is ensured where it is needed, never at launch** (`Library::ensure_root`): the app's own default and `SOMESCRIPT_LIBRARY` are made on demand, a folder the user chose is reported if it vanishes, never recreated empty. `GET /api/settings` and the first-run gate (`src/onboarding/`) read config and environment only and must not open the library folder: the OS may ask permission for it (macOS Documents, Windows' Controlled folder access), and that has to happen on the setup screen, next to its explanation. A folder error must name the folder and a next step: use `ApiError::io_at(..)` (message plus `hint`), not `?` on an `io::Error` (`From<io::Error>` answers a bare "File not found", which is right for the editor's file routes and wrong for a folder).
- **Log with `log::` macros, never `eprintln!`.** A release build on Windows has no console; `somescript.log` (and Settings > Diagnostics) is the only place its errors are visible.
- **Windows-only code can be compile-checked from Linux**: `rustup target add x86_64-pc-windows-gnu`, mingw-w64, then `cargo check --all-targets --target x86_64-pc-windows-gnu` (and `clippy ... -D warnings`: the Windows CI job runs it).
- Rust tests: `cd apps/tauri/src-tauri && cargo test`. Sidecars (Tectonic, SyncTeX) come from `bun run desktop:sidecars` and are only needed for release builds and the `--ignored real_` test.
- End-to-end tests (`cd apps/tauri && bun run web:build && (cd src-tauri && cargo build) && xvfb-run -a bun run e2e`) drive the real server and UI with a scripted model provider and a stand-in Tectonic; new editor or desktop features should get a spec in `apps/tauri/e2e/`.

## CI/CD

GitHub Actions in `.github/` gate merges (CI, Desktop, Security: three aggregate checks), ship the desktop app (tag `desktop-vX.Y.Z` makes a draft release) and watch production deploys. Vercel and Railway still deploy through their own Git integrations. See [docs/ci-cd.md](docs/ci-cd.md): it lists what to turn on in GitHub, what the platforms actually do today, and the commands to run every check locally. Actions are pinned to commit SHAs; keep them that way.

## Further Reading

For deeper dives, see:
- [OpenWiki quickstart](openwiki/quickstart.md) — entry point to all docs
- [Architecture overview](openwiki/architecture.md) — system boundaries, request flow, storage model
- [Editor app docs](openwiki/editor.md) — file operations, search, viewer architecture
- [Operations and compilation flow](openwiki/operations.md) — compiler modes, caching, differential sync
- [Auth, dashboard, and web app](openwiki/auth-and-web.md) — Clerk setup, workspace boundaries

See [AGENTS.md](AGENTS.md) for detailed agent guidance on scope, constraints, and Next.js 16 specifics.

<!-- OPENWIKI:START -->

## OpenWiki

This repository has a generated `openwiki/` evidence index. It is optional just-in-time context, not required startup reading.

- Treat source code and tests as authoritative. A brief's unknowns and review items are verification gaps, not automatic requirements.
- Prefer the narrowest quiet validation that proves the changed behavior. Preserve complete failure output.

The scheduled OpenWiki GitHub Actions workflow refreshes the repository wiki. Do not hand-edit generated OpenWiki pages unless explicitly asked; prefer updating source code/docs and letting OpenWiki regenerate.

<!-- OPENWIKI:END -->
