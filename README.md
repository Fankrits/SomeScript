<div align="center">

<img src="apps/web/public/logo512.png" alt="SomeScript" width="112" height="112" />

# SomeScript

**A modern LaTeX editor with an AI assistant. Free on your desktop, or hosted in the cloud.**

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-0f4c5c.svg?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/desktop-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-0f4c5c?style=flat-square)](#-install-the-desktop-app)
[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%20v2-0f4c5c?style=flat-square)](https://tauri.app/)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-0f4c5c?style=flat-square)](https://nextjs.org/)
[![Bun](https://img.shields.io/badge/Bun-1.4.5-0f4c5c?style=flat-square)](https://bun.sh/)

[Install](#-install-the-desktop-app) · [Features](#-features) · [Architecture](#-architecture) · [Develop](#-development) · [Docs](#-documentation) · [License](#-license)

</div>

---

SomeScript comes in two flavours that share **one editor**:

|                  | 🖥️ **SomeScript Desktop**                                                 | ☁️ **SomeScript Cloud**              |
| :--------------- | :------------------------------------------------------------------------ | :----------------------------------- |
| **What it is**   | A free app for macOS, Windows and Linux                                   | The hosted platform                  |
| **Your files**   | Plain folders on your computer                                            | Workspaces and projects in the cloud |
| **Compiling**    | Bundled [Tectonic](https://tectonic-typesetting.github.io/), runs locally | Containerised compile service        |
| **Account**      | None. No telemetry, no subscription                                       | Sign-in, workspaces, billing         |
| **AI assistant** | Bring your own API key                                                    | Hosted Eve agent                     |

The editor itself is CodeMirror 6 with LaTeX highlighting, a PDF preview with SyncTeX, project-wide search and replace, and an assistant that can read, edit and compile your project.

---

## 📦 Install the desktop app

Pick one. Each command installs the latest release. The `curl` and `irm` installers verify the download's SHA-256 against the release's `SHA256SUMS.txt` and stop on a mismatch.

```sh
# macOS (Homebrew)
brew tap Fankrits/somescript https://github.com/Fankrits/SomeScript && brew trust Fankrits/somescript && brew install --cask somescript

# macOS or Linux (shell installer)
curl -fsSL https://github.com/Fankrits/SomeScript/releases/latest/download/install.sh | sh

# Windows (PowerShell)
irm https://github.com/Fankrits/SomeScript/releases/latest/download/install.ps1 | iex
```

> Homebrew 7 and later ask you to trust a third-party tap (`brew trust`). On an older Homebrew, leave that step out.

Prefer a normal installer? Download one from the [latest release](https://github.com/Fankrits/SomeScript/releases/latest):

| Platform                            | File                                         | Requirements                                              |
| :---------------------------------- | :------------------------------------------- | :-------------------------------------------------------- |
| **macOS** (Apple Silicon and Intel) | `SomeScript-<version>-macos-universal.dmg`   | macOS 12 or later                                         |
| **Windows** (x64)                   | `SomeScript-<version>-windows-x64-setup.exe` | Windows 10 or 11                                          |
| **Linux** (x64)                     | `.AppImage` (updates itself), `.deb`, `.rpm` | glibc 2.39 or newer (Ubuntu 24.04, Debian 13, Fedora 40+) |

> [!NOTE]
> Releases are **not code-signed yet**. Installing with the commands above avoids the macOS Gatekeeper and Windows SmartScreen prompts. A downloaded `.dmg` or `.exe` shows them once (macOS: right-click, then Open. Windows: More info, then Run anyway).

<details>
<summary><b>Uninstall</b></summary>

- **Homebrew**: `brew uninstall --cask somescript`
- **macOS (installer script or `.dmg`)**: delete `SomeScript.app`
- **Linux**: `rm -rf ~/.local/share/somescript ~/.local/bin/somescript ~/.local/share/applications/somescript.desktop` (`.deb` and `.rpm`: use your package manager)
- **Windows**: Settings → Apps → Installed apps → SomeScript

Your projects are never touched by an uninstall.

</details>

---

## ✨ Features

### Shared by both editions

- 📄 **A real editor.** CodeMirror 6 with LaTeX syntax highlighting, a file tree, multi-file search and replace, dark and light themes, and a **Visual mode** that renders your LaTeX source as a WYSIWYG view.
- ⚡ **Instant compiling.** [Tectonic](https://tectonic-typesetting.github.io/) means no multi-gigabyte TeX Live install. Bundled in the desktop app, a Bun microservice in the cloud.
- 🎯 **SyncTeX navigation.** Click in the PDF to jump to the source, and back. Powered by the official `synctex` CLI.
- 🖼️ **PDF preview.** Embedded [EmbedPDF](https://embedpdf.com/) viewer with zoom, pan, text selection and automatic refresh on compile.
- 🤖 **AI assistant.** Reads, edits, writes, searches and compiles your project, and asks for confirmation before it acts (human-in-the-loop cards).
- 🔎 **Command palette.** Fuzzy search over every action and file.

### Desktop only

- 📁 **Projects are folders.** Choose where they live on first launch and open them in any other tool. Deleted projects wait in the trash for 7 days.
- 🌐 **Works offline.** Tectonic fetches LaTeX packages the first time a document needs them. **Prepare for offline use** downloads the common ones up front.
- 🔑 **Bring-your-own-key AI.** OpenAI, Anthropic, OpenRouter, Gemini, a local model such as Ollama, or any OpenAI-compatible endpoint. Keys stay on your computer and are never shown again after saving.
- 🔄 **Updates itself.** Signed releases, verified against a public key built into the app. One-click install, and you can turn the automatic check off in **Settings → About**.
- 🔒 **Private by design.** The app talks to a server on `127.0.0.1` only. No account, no telemetry. The only network use is package downloads, update checks and the AI provider you choose.

### Cloud only

- 🏢 **Workspaces and auth.** Clerk-authenticated dashboard with multi-tenant isolation and database-backed project authorisation.
- 💳 **Billing and quotas.** Stripe subscriptions (Pro and Team) with AI credit tracking.
- 🐳 **Docker-ready.** Compose file for PostgreSQL, Redis (caching and rate limiting) and RustFS (S3-compatible storage).

---

## 🏗️ Architecture

The desktop app **does not fork the editor**. Vite aliases `@/` to `apps/editor`, so both products compile the same UI source, and the desktop build re-implements the editor's `/api/*` routes in Rust.

```mermaid
flowchart LR
  subgraph Cloud
    web["apps/web<br/>site, auth, billing"] --> editor["apps/editor<br/>Next.js editor"]
    editor --> compiler["apps/compiler<br/>Bun + Tectonic + SyncTeX"]
    editor --> store[("Postgres · Redis · S3")]
  end
  subgraph Desktop
    tauri["apps/tauri<br/>Tauri v2 + Rust API"] -. "same UI source" .-> editor
    tauri --> tectonic["bundled Tectonic"]
    tauri --> fs[("project folders")]
  end
```

| App                                        | Port         | Role                                                                 | Stack                                                      |
| :----------------------------------------- | :----------- | :------------------------------------------------------------------- | :--------------------------------------------------------- |
| [`apps/tauri`](apps/tauri)                 | `1420` (dev) | Desktop app: project library, editor, bring-your-own-key AI, updater | Tauri v2, Rust (axum), Vite, React                         |
| [`apps/web`](apps/web)                     | `3000`       | Landing page, dashboard, project management, Stripe                  | Next.js 16, Clerk, Drizzle ORM, Tailwind CSS               |
| [`apps/compiler`](apps/compiler)           | `3001`       | Compiles TeX to PDF with differential file sync and Redis caching    | Bun, Tectonic, SyncTeX, Redis                              |
| [`apps/editor`](apps/editor)               | `3002`       | Core editor: file tree, PDF viewer, SyncTeX, Eve AI chat             | Next.js 16, CodeMirror, `@embedpdf`, `@assistant-ui/react` |
| [`apps/docs`](apps/docs)                   | `3003`       | Documentation site                                                   | Nuxt, Docus, KaTeX                                         |
| [`apps/collaboration`](apps/collaboration) | n/a          | Real-time collaboration service                                      | Hocuspocus (Yjs) on Bun                                    |

<details>
<summary><b>Repository layout</b></summary>

```
.
├── apps/            # tauri, web, editor, compiler, docs, collaboration
├── Casks/           # Homebrew cask for the desktop app (the tap is this repository)
├── docs/            # CI/CD and release documentation
├── openwiki/        # In-repo developer wiki
├── docker-compose.yml   # PostgreSQL, Redis, RustFS (S3) and compiler for local development
└── package.json     # Bun workspace root (Turborepo)
```

</details>

<details>
<summary><b>Tech stack</b></summary>

- **Runtime and tooling**: [Bun](https://bun.sh/) 1.4.5, Node 26, [Turborepo](https://turbo.build/)
- **Desktop**: [Tauri v2](https://tauri.app/), Rust ([axum](https://github.com/tokio-rs/axum))
- **Frontend**: [Next.js 16](https://nextjs.org/) (App Router), [React 19](https://react.dev/), [Nuxt](https://nuxt.com/)
- **LaTeX**: [Tectonic](https://tectonic-typesetting.github.io/), [SyncTeX](https://github.com/jlaurens/synctex)
- **Editor and PDF**: [CodeMirror 6](https://codemirror.net/), [EmbedPDF](https://embedpdf.com/)
- **AI**: [`@assistant-ui/react`](https://assistant-ui.com/), Vercel AI SDK, Eve (cloud). A provider-agnostic Rust agent loop (desktop)
- **Data**: PostgreSQL (Drizzle ORM), Redis, RustFS (S3-compatible)
- **Auth and billing**: Clerk, Stripe

</details>

---

## 🚀 Development

```sh
git clone https://github.com/Fankrits/SomeScript.git
cd SomeScript
bun install
```

**Prerequisites:** [Bun](https://bun.sh/) `1.4.5`. For the cloud apps, Docker and Docker Compose. For the desktop app, a stable [Rust](https://rustup.rs/) toolchain and the [Tauri system dependencies](https://v2.tauri.app/start/prerequisites/) for your OS.

### Desktop app

```sh
cd apps/tauri
bun run desktop:sidecars   # downloads Tectonic (checksum-verified) and builds SyncTeX
bun run tauri dev          # Vite on :1420, Rust API on :1430, native window
```

No accounts or environment variables needed. Before a pull request:

```sh
cd apps/tauri && bun run typecheck && bun run lint && bun run format:check && bun run web:build && bun test
cd apps/tauri/src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

> [!IMPORTANT]
> If you add a Next.js or Clerk import, or an `/api` call, to the editor's client code, give it a shim or a Rust route. `bun run web:build && bun test` in `apps/tauri` fails and names the path if you forget.

### Cloud platform

```sh
docker compose up -d   # PostgreSQL, Redis, RustFS, compiler
bun dev                # web on :3000, editor on :3002
```

Run services on their own:

```sh
cd apps/web && bun dev                       # landing page and dashboard
cd apps/editor && bun dev                    # editor
cd apps/compiler && bun --watch index.ts     # compiler microservice
cd apps/docs && bun dev                      # documentation site
```

Every check CI runs, as a command you can run locally, is listed in [`docs/ci-cd.md`](docs/ci-cd.md).

---

## 📚 Documentation

|                                                  |                                                                                         |
| :----------------------------------------------- | :-------------------------------------------------------------------------------------- |
| 🖥️ [Desktop app guide](apps/tauri/README.md)     | Install, first-run setup, AI assistant, updates, security model, building and releasing |
| 🚦 [CI/CD](docs/ci-cd.md)                        | Workflows, required checks, release secrets, running every check locally                |
| 📖 [OpenWiki quickstart](openwiki/quickstart.md) | Architecture overview, request flows, storage abstractions                              |
| 🏗️ [Architecture](openwiki/architecture.md)      | System boundaries and database schema                                                   |
| ⚙️ [Operations](openwiki/operations.md)          | Compile pipeline, differential sync, S3 file storage                                    |

---

## 🤝 Contributing

Issues and pull requests are welcome. Run the checks above before you open a PR. By submitting a contribution you agree it is licensed under the Apache License 2.0, as described in section 5 of the [license](LICENSE).

## 📜 License

SomeScript is licensed under the [Apache License, Version 2.0](LICENSE).

```
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0
```

Third-party software bundled with the desktop app (Tectonic, SyncTeX and others) keeps its own license. They are listed in [`apps/tauri/src-tauri/THIRD_PARTY_LICENSES.md`](apps/tauri/src-tauri/THIRD_PARTY_LICENSES.md).

<div align="center">
<sub>Built with Tauri, Next.js, Rust and Bun.</sub>
</div>
