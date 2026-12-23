# EduVis On-Device

> **Language / Bahasa:** [Indonesia](#bahasa-indonesia) · [English](#english)
> **Documentation:** [GitHub Pages](./docs/index.html) · [Panduan Indonesia](./docs/id/index.html) · [English guide](./docs/en/index.html)

---

## Bahasa Indonesia

### Ringkasan

**EduVis On-Device** (`EduVis-Ai-OnDevice-Studio`) adalah workspace AI 100% lokal yang menjadikan **Chrome Built-in On-Device AI** (`window.LanguageModel` Gemini Nano / Gemma 4, `PromptAPIMultimodalInput`, `Summarizer`, `Writer`, dan `LanguageDetector`) sebagai mesin inferensi utama langsung di browser. Melalui **Chrome Host LAN Relay** (`/api/lan-relay`) dan proxy **HTTPS LAN** (port `3444`), satu Mac dengan Chrome Host dapat membagikan kemampuan AI on-device beserta QR Code ke aplikasi native macOS (`EduVis On-Device.app`), HP Android, iPhone, dan tablet di jaringan Wi-Fi yang sama.

### Mengapa Backend Chrome On-Device AI?

Selama ini, menjalankan AI lokal sering menuntut kompromi yang melelahkan: memasang runtime terpisah, mengelola dependensi Python/C++, serta menyalin model berukuran besar di setiap perangkat. **EduVis On-Device** membalik pendekatan tersebut dengan menjalankan inferensi langsung di dalam Google Chrome melalui akselerasi WebGPU/NPU/CPU perangkat:

- **Kedaulatan data penuh tanpa biaya token:** Seluruh prompt, dokumen sensitif, gambar, dan riwayat percakapan diproses di perangkat atau jaringan Wi-Fi Anda sendiri—tanpa API key berbayar dan tanpa mengirim data ke cloud.
- **Nol friksi instalasi runtime AI:** Tidak perlu server LLM terpisah untuk memulai; cukup jalankan `Start EduVis.command` dan Chrome langsung menjadi host inferensi siap pakai.
- **Multimodal & kesadaran bahasa menyatu:** Pembacaan dokumen (`PDF`, `DOCX`, `XLSX`, `CSV`, kode), analisis gambar (`PromptAPIMultimodalInput`), dikte suara auto-submit, dan deteksi bahasa (`LanguageDetector`) berjalan dalam satu alur berlatensi rendah.
- **Satu host untuk banyak perangkat (LAN Relay):** Lewat proxy HTTPS (`3444`) dan QR Code 1-klik, perangkat klien ringan seperti HP atau `EduVis On-Device.app` ikut menikmati AI on-device tanpa mengunduh bobot model sendiri.

### Fitur Utama

- **Mode Kerja Lengkap:** `GenUI` (Generative UI interaktif berbasis OpenUI), `Chat`, `Agent` (alat lokal: kalkulator, profiler data, inspeksi dokumen), `Tim Agen` (Perencana → Eksekutor → Peninjau), `Arena`, dan `Live` (percakapan suara/vision).
- **Analisis File & Gambar Multimodal:** Mendukung dokumen (`PDF`, `DOCX`, `XLSX`, `CSV`, `PPTX`, kode) dengan RAG lokal serta gambar yang dikirim langsung ke Chrome Prompt API.
- **Input Suara Cerdas + Auto-Submit:** Browser memakai `SpeechRecognition` bawaan; aplikasi native macOS memakai `SFSpeechRecognizer` on-device. Hasil dikte otomatis diperiksa oleh **Chrome `LanguageDetector` API** untuk menyelaraskan toggle `ID / EN` dan bahasa respons/TTS.
- **Berbagi HTTPS LAN + QR Code 1-Klik:** Ikon QR Code di toolbar atas dan panel **Kontrol → Server** menampilkan tautan `https://<IP-WiFi>:3444` lengkap dengan QR Code offline.
- **Mode Live Anti-Sleep:** Memakai **Screen Wake Lock API** agar layar Android/iPhone tidak mati selama sesi Live berjalan, serta TTS neural lokal (`tts_engine/`) dengan penutup audio halus tanpa noise ekor. Pada paket macOS portable, aset TTS diunduh setelah pengguna menyetujui setup saat Neural TTS pertama kali diaktifkan; fitur AI utama tetap tersedia jika setup ditolak.
- **Kontrol Tampilan & Workspace Persisten:** Pengatur ukuran teks percakapan (`AA`, `12 px`–`22 px`), tema Gelap/Terang, bookmark, memori, ekspor Markdown/JSON/PDF/Word, dan penyimpanan SQLite lokal (`.data/eduvis.db`).
- **Galeri Prompt & Roleplay yang dapat dikelola:** Template dapat dibuat, diedit, dan dihapus; starter Roleplay menggunakan persona tetap agar karakter konsisten.
- **Perbaikan OpenUI lokal:** Keluaran OpenUI yang tidak valid dapat dinormalisasi, divalidasi, lalu diterapkan tanpa mengirim konten ke layanan eksternal.

### Mulai Cepat (macOS 1-Klik)

```bash
./"Start EduVis.command"
```

Skrip ini otomatis:
1. Menjalankan server web (`http://127.0.0.1:47832`) dan proxy **HTTPS LAN** (`https://<IP-WiFi>:3444`).
2. Mengecek flag di `Local State` Chrome & bobot model on-device via `scripts/ensure_chrome_requirements.sh`. Jika belum siap, halaman `/cek-requirement-chrome.html?autodownload=1` otomatis dibuka untuk mengunduh model.
3. Membuka Chrome dengan seluruh flag Built-in AI dan WebGPU aktif.

### Menjalankan Manual (Pengembangan)

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Buka `http://localhost:3000` di Google Chrome (kunjungi `/cek-requirement-chrome.html` untuk memeriksa status WebGPU, kuota storage, dan API Built-in AI).

### Build Web & Aplikasi Native macOS

```bash
npm run typecheck
npm run build:all
```

Untuk membangun paket sesuai OS yang sedang digunakan:

```bash
npm ci
npm run build:platform
```

Perintah ini memilih builder otomatis:

- macOS → paket aplikasi `.app` / DMG
- Windows → installer NSIS `.exe`
- Linux → `AppImage` dan paket `.deb`

`npm run build:all` membangun aplikasi web Next.js (`next build --webpack`) sekaligus mengompilasi `EduVis On-Device.app` (`macos/build_macos_app.py`).

> **Catatan Aplikasi Native macOS:** `EduVis On-Device.app` menggunakan `WKWebView` dan otomatis membuka tab Chrome Host di background pada `http://127.0.0.1:47832` apabila Chrome Host belum terhubung ke `/api/lan-relay`.
> Server native hanya menjalankan aplikasi web; tidak ada runtime model terpisah yang diperlukan atau ditunggu saat startup. PID launcher disimpan di Application Support agar server yang tertinggal setelah aplikasi berhenti dapat dikenali dan dihentikan sebelum startup berikutnya. Stop, restart, dan keluar aplikasi menunggu proses launcher selesai; PID diverifikasi terhadap command launcher sebelum dihentikan.

### Build Portable

```bash
npm ci
npm run build:portable
```

Perintah ini membangun paket untuk OS dan arsitektur komputer yang menjalankannya:

- macOS: `.app` dalam ZIP dan DMG unsigned; `arm64` pada Apple Silicon atau `x64` pada Mac Intel.
- Windows x64: executable portable `.exe`.
- Linux x64: AppImage portable.

Build macOS memerlukan macOS 13 Ventura atau lebih baru dan harus dijalankan pada Mac dengan arsitektur target. Chrome Built-in On-Device AI mungkin tidak tersedia pada semua perangkat Intel; hal itu bergantung pada dukungan Chrome dan perangkat.

---

## English

### Overview

**EduVis On-Device** (`EduVis-Ai-OnDevice-Studio`) is a 100% local AI workspace built around **Chrome Built-in On-Device AI** (`window.LanguageModel` Gemini Nano / Gemma 4, `PromptAPIMultimodalInput`, `Summarizer`, `Writer`, and `LanguageDetector`). Through the **Chrome Host LAN Relay** (`/api/lan-relay`) and **HTTPS LAN** proxy (port `3444`), a single Mac running Chrome Host can share on-device AI capabilities via QR Code with the native macOS app (`EduVis On-Device.app`), Android phones, iPhones, and tablets on the same Wi-Fi network.

### Why the Chrome On-Device AI Backend?

Running AI locally has traditionally meant installing separate model servers, wrestling with Python/C++ toolchains, and duplicating multi-gigabyte weights across devices. **EduVis On-Device** takes a cleaner approach by running inference directly inside Google Chrome with WebGPU/NPU/CPU acceleration:

- **Complete data sovereignty at zero token cost:** Prompts, sensitive documents, images, and conversation history stay on your device and trusted local network—no paid API keys and no cloud data exposure.
- **Zero extra AI runtime overhead:** No standalone LLM daemon to compile or manage; running `Start EduVis.command` turns Chrome into a ready-to-serve inference host.
- **Cohesive multimodal & language pipeline:** Document profiling (`PDF`, `DOCX`, `XLSX`, `CSV`, code), image analysis (`PromptAPIMultimodalInput`), auto-submit voice dictation, and `LanguageDetector` language alignment work together seamlessly.
- **One host, many devices via LAN Relay:** Via the HTTPS LAN proxy (`3444`) and 1-click QR Code, lightweight clients like phones or `EduVis On-Device.app` use on-device AI without downloading model weights locally.

### Workspace Tools

- **Manageable Prompt Gallery & Roleplay starters:** Create, edit, and delete templates; roleplay starters use a fixed persona.
- **Local OpenUI repair:** Normalize and validate malformed OpenUI output before applying the repaired result locally.

### Quick Start (macOS 1-Click)

```bash
./"Start EduVis.command"
```

This starts the web server (`http://127.0.0.1:47832`) and HTTPS LAN proxy (`3444`), checks Chrome flags and model weights via `scripts/ensure_chrome_requirements.sh` (opening `/cek-requirement-chrome.html?autodownload=1` on first setup if needed), and launches Chrome with Built-in AI and WebGPU flags enabled.

### Development & Full Build

```bash
npm ci
npm run typecheck
npm run build:all
```

`npm run build:all` builds both the Next.js web app and the native macOS bundle (`EduVis On-Device.app`).

To build an installer for the OS you are currently using:

```bash
npm ci
npm run build:platform
```

The universal command automatically selects macOS packaging, Windows NSIS, or Linux AppImage/DEB.

### Portable Build

```bash
npm ci
npm run build:portable
```

This creates a portable artefact on the OS running the command:

- macOS: native-architecture `.app` inside a ZIP plus unsigned DMG (`arm64` on Apple Silicon, `x64` on Intel)
- Windows: one-file portable `.exe`
- Linux: portable AppImage

Chrome Built-in On-Device AI is the inference runtime. Offline TTS assets are optional and are not required to start the application. The macOS portable app downloads pinned, SHA-256-verified VITS/Piper assets only after the user consents on first Neural TTS use; the assets and Python environment are stored in the user data directory. This setup downloads about 366 MB of model/source assets and needs several GB of disk space for Python dependencies. The VITS model is non-commercial; review all third-party licenses before use. TTS can be declined without affecting the main AI features.

> **Intel Macs:** Run the build on an Intel Mac to produce the `x64` package; Apple Silicon produces `arm64`. The native macOS package currently requires macOS 13 Ventura or later. The app shell can run, but Chrome Built-in On-Device AI availability still depends on Chrome and device support.
