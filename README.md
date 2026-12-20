# EduVis LiteRT Studio

> **Language / Bahasa:** [Indonesia](#bahasa-indonesia) · [English](#english)
> **Documentation:** [GitHub Pages](./docs/index.html) · [Panduan Indonesia](./docs/id/index.html) · [English guide](./docs/en/index.html)

---

## Bahasa Indonesia

### Ringkasan

EduVis LiteRT Studio adalah workspace AI lokal untuk web, macOS, Windows, dan Linux. Antarmukanya dibangun dengan Next.js dan React; runtime model lokal berkomunikasi melalui API OpenAI-compatible LiteRT-LM. Data workspace—thread, dokumen, memori, bookmark, dan Mini-App—disimpan di SQLite lokal. Fitur opsional yang memakai layanan eksternal, seperti Gemini Live, memerlukan jaringan dan kredensial penyedia terkait.

### Fitur

- **Chat, GenUI, Agent, dan Tim Agen:** gunakan percakapan biasa, buat UI interaktif berbasis OpenUI, jalankan alat lokal, atau minta pipeline perencana–eksekutor–peninjau.
- **Model lokal:** koneksikan LiteRT-LM yang berjalan pada mesin ini. Status runtime dan model yang tersedia dapat diperiksa dari workspace.
- **Dokumen dan RAG lokal:** unggah dokumen untuk pencarian dan konteks percakapan; indeks workspace disimpan dalam basis data lokal.
- **Renderer visual:** diagram Mermaid, grafik Chart.js, rumus KaTeX, HTML sandbox, SVG, Markdown, serta blok kode. Aset renderer yang digunakan aplikasi berada di `public/vendor/`.
- **Workspace persisten:** riwayat percakapan, folder, pencarian, bookmark, memori, ekspor, fork, dan sinkronisasi real-time melalui SSE.
- **Antarmuka bilingual:** pilih Bahasa Indonesia atau English dari tombol ID/EN di header; pilihan disimpan di browser ini.
- **Audio, gambar, dan dokumen:** fitur kamera/mikrofon, input gambar, ekstraksi dokumen, dan TTS/ASR lokal tersedia sesuai dukungan runtime dan izin sistem.
- **Aplikasi macOS:** shell Swift berbasis WebKit menyediakan akses native seperti pemilih berkas dan integrasi aplikasi.
- **Aplikasi Windows dan Linux:** shell Electron lintas platform menjalankan server Next.js lokal dan memakai UI yang sama dengan aplikasi web. Installer Windows dan paket Linux dibuat pada runner OS masing-masing melalui GitHub Actions.
- **Opsional:** Gemini Live membutuhkan internet dan API key Gemini. Fitur ini bukan inferensi lokal.

### Persyaratan

- Windows atau Linux untuk membangun installer desktop pada sistem operasi yang sesuai; pengguna dapat mengambil build dari tab Actions di GitHub.
- macOS dan Xcode Command Line Tools untuk mengompilasi shell Swift macOS.
- Node.js yang kompatibel dengan `package-lock.json` dan npm.
- LiteRT-LM yang berjalan lokal untuk inferensi model lokal.
- Python 3.10 atau lebih baru jika memilih memasang CLI LiteRT-LM dari aplikasi; Python 3.11 jika memilih setup TTS/ASR lokal.

Paket Windows/Linux mengemas server Next.js dan runtime Electron. Pada penggunaan pertama, aplikasi menawarkan pemasangan CLI LiteRT-LM ke virtual environment tersendiri setelah konfirmasi; model tidak disertakan dan tidak diunduh. TTS/ASR juga ditawarkan, tetapi memerlukan aset pihak ketiga yang harus disiapkan sendiri sebelum dependensinya dipasang. Versi Python tambahan mungkin diperlukan untuk proses packaging macOS. Lihat pesan dan pemeriksaan pada `macos/package_macos.py` sebelum membuat paket distribusi.

### Mulai cepat: aplikasi web

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Jalankan LiteRT-LM secara terpisah, lalu sesuaikan `.env.local`:

```dotenv
LITERTLM_BASE_URL=http://127.0.0.1:1235/v1
# Opsional:
# LITERTLM_MODEL=nama-model
# LITERTLM_API_KEY=local
```

`npm run dev:local` menjalankan helper lokal untuk aplikasi dan berbagi jaringan. Gunakan hanya pada jaringan yang Anda percaya dan tinjau opsi script sebelum membuka akses jaringan.

### Menyiapkan TTS lokal

```bash
python3.11 scripts/setup_local_tts.py
```

Script ini menyiapkan environment Python terpisah pada `tts_engine/.venv_tts/`, tetapi tidak mengunduh source TTS maupun bobot model. Source TTS-Indonesia-Gratis dan aset model tidak disertakan dalam repository karena merupakan dependensi pihak ketiga dengan ketentuan penggunaan tersendiri. Ikuti petunjuk di [repository upstream](https://github.com/drat/TTS-Indonesia-Gratis), tempatkan source dan aset yang diperlukan pada path yang diperiksa script, lalu jalankan setup. README upstream menyatakan model tidak boleh digunakan untuk tujuan komersial; tinjau seluruh lisensi sebelum menggunakan atau mendistribusikan aset. Fitur TTS bersifat opsional.

### Pengembangan dan validasi

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

Untuk perubahan perilaku aplikasi yang menyentuh streaming, state, rendering, API, atau alur server, validasi seluruh ekosistem:

```bash
npm run build:all
```

Perintah tersebut membangun web Next.js dan aplikasi native macOS. Untuk membuat paket DMG pengujian:

```bash
npm run package:macos
```

Paket macOS yang dihasilkan dapat memerlukan konfigurasi signing/notarization sebelum distribusi publik. Jangan menganggap build pengujian unsigned sebagai rilis siap edar.

### Aplikasi desktop Windows dan Linux

#### Jalankan dan build di Windows

Jalankan pada Windows x64:

```bash
npm ci
npm run desktop:dev
```

Perintah development berjalan sampai aplikasi ditutup. Setelah itu, buat installer:

```bash
npm run desktop:package
```

`desktop:dev` membuka aplikasi Electron dengan server Next.js development. `desktop:package` membangun ulang server standalone, lalu membuat installer NSIS. File installer berada di `dist/desktop/installers/`.

#### Build Linux

Jalankan pada Linux x64:

```bash
npm ci
npm run desktop:package
```

Perintah tersebut membangun server Next.js standalone dan menghasilkan AppImage serta paket DEB di `dist/desktop/installers/`. Build installer dijalankan pada OS target; jangan menjalankan script packaging ini di macOS.

#### Build Windows dan Linux dari macOS

Gunakan workflow **Build Windows and Linux desktop apps** di [GitHub Actions](https://github.com/subuh-kurniawan/Eduvis-LiteRT-Studio-/actions/workflows/desktop-build.yml):

1. Push perubahan ke branch `main` atau jalankan workflow secara manual dari tab **Actions**.
2. Tunggu job Windows dan Linux selesai.
3. Unduh artefak `EduVis-LiteRT-Studio-windows` dan/atau `EduVis-LiteRT-Studio-linux` dari run tersebut. Artefak disimpan selama 30 hari.

Aplikasi desktop menyimpan database per pengguna di direktori data OS. Saat pertama kali dibuka, aplikasi dapat menawarkan pemasangan CLI LiteRT-LM setelah konfirmasi; model tidak disertakan dan tidak diunduh. TTS/ASR juga opsional, memerlukan Python 3.11, aset pihak ketiga, dan persetujuan sebelum dependensi dipasang.

#### Aplikasi native macOS

Packaging DMG saat ini hanya mendukung Mac Apple Silicon. Siapkan Xcode Command Line Tools serta Python framework 3.14 di `/Library/Frameworks/Python.framework/Versions/3.14` dan Python 3.11 dari Homebrew di `/opt/homebrew/opt/python@3.11/Frameworks/Python.framework/Versions/3.11`. Script juga mengunduh Node.js 24.24.0 dan memverifikasi checksum SHA-256, jadi akses internet diperlukan.

```bash
npm ci
npm run package:macos
```

`package:macos` menjalankan `build:all` (web Next.js dan shell native) sebelum packaging. DMG uji unsigned dan file checksum berada di `dist/macos/`; nama DMG saat ini `EduVis-LiteRT-Studio-1.0.0-macos-arm64-unsigned-test.dmg`. Penandatanganan dan notarization mungkin diperlukan sebelum distribusi publik.

Saat pertama kali dibuka, aplikasi dapat menawarkan pemasangan CLI LiteRT-LM setelah konfirmasi. Instalasi membutuhkan Python 3.10+ dan akses ke PyPI; CLI ditempatkan di virtual environment aplikasi. Model tidak termasuk, tidak diunduh, dan harus ditambahkan secara terpisah. Anda dapat mengelola atau memulai ulang backend melalui menu **Runtime lokal**.

Setup TTS/ASR bersifat opsional dan hanya berjalan setelah konfirmasi. Python 3.11 diperlukan. Source dan model pihak ketiga tidak dikemas atau diunduh aplikasi; salin aset yang dibutuhkan ke folder **Runtime lokal → Buka folder data TTS/ASR**, tinjau lisensinya, lalu pilih **Siapkan TTS/ASR lokal**. Aplikasi memasang dependensi Python ke virtual environment pada direktori data pengguna.

### Privasi dan keamanan

- `.env.local`, basis data lokal, model, environment Python, hasil build, dan arsip backup tidak seharusnya dipublikasikan.
- Template konfigurasi yang aman untuk dibagikan tersedia di `.env.example`.
- Jangan menaruh API key atau kredensial nyata di source, README, issue, atau riwayat commit.
- Model lokal dijalankan pada mesin pengguna; integrasi layanan cloud tetap mengirim permintaan ke penyedia tersebut.
- Periksa lisensi aset pihak ketiga di `public/vendor/licenses/` dan [repository TTS upstream](https://github.com/drat/TTS-Indonesia-Gratis).
- Aplikasi ini tidak menjanjikan bahwa semua sumber data atau semua fitur eksternal sepenuhnya offline.

### Struktur proyek

| Path | Kegunaan |
| --- | --- |
| `src/app/` | Route Next.js, API routes, metadata, dan stylesheet global |
| `src/components/` | Workspace, renderer, modal, sidebar, dan komponen UI |
| `src/lib/` | Integrasi runtime, persistence, pemrosesan dokumen, dan helper |
| `public/vendor/` | Aset renderer JavaScript, font, dan notifikasi lisensi |
| `macos/` | Shell native Swift dan script build/package macOS |
| `desktop/` | Main process Electron untuk shell desktop lintas platform |
| `scripts/` | Helper pengembangan, backup, dan setup TTS lokal |
| `tests/` | Tes regresi berbasis Node.js |
| `docs/` | Dokumentasi statis bilingual untuk GitHub Pages |

### Dokumentasi, kontribusi, dan lisensi

Panduan yang lebih lengkap tersedia pada [dokumentasi Indonesia](./docs/id/index.html) dan [English documentation](./docs/en/index.html). Dokumentasi situs dapat dipublikasikan melalui GitHub Pages menggunakan workflow di `.github/workflows/pages.yml`; pada repository, pilih **Settings → Pages → Build and deployment → GitHub Actions**.

Sebelum mengirim perubahan, jalankan tes, lint, dan typecheck yang relevan. Hindari memasukkan data runtime, kredensial, model berukuran besar, atau file hasil build. Lisensi proyek utama perlu ditentukan oleh pemilik repository; komponen pihak ketiga tetap tunduk pada lisensi masing-masing.

---

## English

### Overview

EduVis LiteRT Studio is a local AI workspace for the web, macOS, Windows, and Linux. Its interface is built with Next.js and React; local models connect through the OpenAI-compatible LiteRT-LM API. Workspace data—threads, documents, memories, bookmarks, and Mini-Apps—is stored in a local SQLite database. Optional integrations that use external services, such as Gemini Live, require network access and the relevant provider credentials.

### Features

- **Chat, GenUI, Agent, and Agent Council:** use standard conversations, create interactive OpenUI experiences, run local tools, or use a planner–executor–reviewer pipeline.
- **Local models:** connect to a LiteRT-LM server running on this machine. Inspect runtime status and available models from the workspace.
- **Local documents and RAG:** upload documents for search and conversation context; the workspace index is stored in the local database.
- **Visual renderers:** Mermaid diagrams, Chart.js charts, KaTeX formulas, sandboxed HTML, SVG, Markdown, and code blocks. Renderer assets used by the app are stored in `public/vendor/`.
- **Persistent workspace:** conversation history, folders, search, bookmarks, memories, exports, forks, and real-time SSE synchronization.
- **Bilingual interface:** choose Bahasa Indonesia or English from the ID/EN selector in the header; the selection is saved in this browser.
- **Audio, images, and documents:** camera/microphone input, image attachments, document extraction, and local TTS/ASR are available subject to runtime support and system permissions.
- **macOS app:** a Swift/WebKit shell provides native integrations such as file pickers and application-level behavior.
- **Windows and Linux apps:** a cross-platform Electron shell runs the local Next.js server and reuses the web UI. Windows installers and Linux packages are built on matching OS runners through GitHub Actions.
- **Optional cloud integration:** Gemini Live requires internet access and a Gemini API key. It is not local inference.

### Requirements

- Windows or Linux to build the desktop installer on its matching operating system; users can download CI builds from the GitHub Actions tab.
- macOS and Xcode Command Line Tools to compile the Swift macOS shell.
- Node.js compatible with `package-lock.json` and npm.
- A local LiteRT-LM server for local model inference.
- Python 3.10+ if you choose to install the LiteRT-LM CLI from the app; Python 3.11 if you choose local TTS/ASR setup.

Windows/Linux packages include the Next.js server and Electron runtime. On first launch, the app offers to install the LiteRT-LM CLI in an isolated virtual environment after confirmation; models are neither bundled nor downloaded. TTS/ASR setup is also offered, but requires third-party assets that you must obtain separately before installing its dependencies. Additional Python versions may be required for macOS packaging. Check the validations and messages in `macos/package_macos.py` before creating a distribution package.

### Quick start: web app

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Run LiteRT-LM separately, then configure `.env.local`:

```dotenv
LITERTLM_BASE_URL=http://127.0.0.1:1235/v1
# Optional:
# LITERTLM_MODEL=model-name
# LITERTLM_API_KEY=local
```

`npm run dev:local` starts the local helper for the app and network sharing. Use it only on a trusted network and review the script options before exposing network access.

### Set up local TTS

```bash
python3.11 scripts/setup_local_tts.py
```

This script creates an isolated Python environment at `tts_engine/.venv_tts/`, but it does not download the TTS source or model weights. TTS-Indonesia-Gratis source and model assets are not included in this repository because they are third-party dependencies with their own terms. Follow the [upstream repository instructions](https://github.com/drat/TTS-Indonesia-Gratis), place the required source and assets at the paths checked by the setup script, then run setup. The upstream README states that its model must not be used commercially; review all licenses before using or redistributing these assets. TTS is optional.

### Development and validation

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

For application behavior changes involving streaming, state, rendering, APIs, or server flows, validate the full ecosystem:

```bash
npm run build:all
```

This builds the Next.js web app and the native macOS app. To package a DMG on a Mac with Xcode Command Line Tools:

```bash
npm ci
npm run package:macos
```

`package:macos` runs `build:all` before packaging. The resulting macOS package may require signing and notarization before public distribution. Do not treat an unsigned test build as a release-ready package.

### Windows and Linux desktop apps

#### Run and build on Windows

Run on Windows x64:

```bash
npm ci
npm run desktop:dev
```

The development command stays open while the app runs. Close it before packaging the installer:

```bash
npm run desktop:package
```

`desktop:dev` runs Electron with the Next.js development server. `desktop:package` builds the standalone server and creates an NSIS installer in `dist/desktop/installers/`.

#### Build on Linux

Run on Linux x64:

```bash
npm ci
npm run desktop:package
```

This creates AppImage and DEB packages in `dist/desktop/installers/`. Electron installers must be built on the target OS.

#### Build Windows/Linux from macOS

Run the **Build Windows and Linux desktop apps** workflow from the [GitHub Actions tab](https://github.com/subuh-kurniawan/Eduvis-LiteRT-Studio-/actions/workflows/desktop-build.yml). It runs automatically on pushes to `main` that change relevant source files, or can be started manually (**Actions → workflow → Run workflow**). When both jobs finish, download `EduVis-LiteRT-Studio-windows` and/or `EduVis-LiteRT-Studio-linux` from the run page. Artifacts are retained for 30 days.

The app stores its database in the OS application-data directory.

On first launch, the app can offer to install the LiteRT-LM CLI after confirmation. Python 3.10+ and access to PyPI are required; the CLI is installed in an app-specific virtual environment. Models are not included or downloaded and must be added separately. You can manage or restart the backend from the **Local runtime** menu.

TTS/ASR setup is optional and only runs after confirmation. Python 3.11 is required. Third-party source and model assets are not bundled or downloaded; use the folder action in the **Runtime lokal** menu to open the TTS/ASR data directory, review the upstream licenses, then select the TTS/ASR setup action. Dependencies are installed into a virtual environment in the user data directory.

#### Native macOS app

DMG packaging currently supports Apple Silicon Macs only. Install Xcode Command Line Tools, Python framework 3.14 at `/Library/Frameworks/Python.framework/Versions/3.14`, and Python 3.11 from Homebrew at `/opt/homebrew/opt/python@3.11/Frameworks/Python.framework/Versions/3.11`. The packaging script also downloads Node.js 24.24.0 and verifies its SHA-256 checksum, so internet access is required.

```bash
npm ci
npm run package:macos
```

`package:macos` runs `build:all` (Next.js web app and native shell) before packaging. The unsigned test DMG and checksum file are written to `dist/macos/`; the current DMG name is `EduVis-LiteRT-Studio-1.0.0-macos-arm64-unsigned-test.dmg`. Signing and notarization may be needed for public distribution.

### Privacy and security

- `.env.local`, the local database, model files, Python environments, build output, and backup archives should not be published.
- `.env.example` contains a shareable configuration template.
- Never put real API keys or credentials in source code, the README, issues, or commit history.
- Local models run on the user's machine; cloud integrations still send requests to their providers.
- Review third-party asset licenses in `public/vendor/licenses/` and the [upstream TTS repository](https://github.com/drat/TTS-Indonesia-Gratis).
- The project does not claim that every data source or every external integration is fully offline.

### Project structure

| Path | Purpose |
| --- | --- |
| `src/app/` | Next.js routes, API routes, metadata, and global styles |
| `src/components/` | Workspace, renderers, modals, sidebar, and UI components |
| `src/lib/` | Runtime integration, persistence, document processing, and helpers |
| `public/vendor/` | Renderer JavaScript assets, fonts, and license notices |
| `desktop/` | Electron main process for the cross-platform desktop shell |
| `macos/` | Native Swift shell and macOS build/package scripts |
| `scripts/` | Development, backup, and local TTS setup helpers |
| `tests/` | Node.js regression tests |
| `docs/` | Bilingual static documentation for GitHub Pages |

### Documentation, contributions, and licensing

Read the [Indonesian guide](./docs/id/index.html) or the [English documentation](./docs/en/index.html). The static site can be published with GitHub Pages using `.github/workflows/pages.yml`; in the repository, select **Settings → Pages → Build and deployment → GitHub Actions**.

Run relevant tests, lint, and type checks before submitting changes. Do not include runtime data, credentials, large model files, or build output. The repository owner should decide the main project's license; third-party components remain subject to their own licenses.
