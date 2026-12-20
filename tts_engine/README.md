# Offline TTS for Live

The Live voice mode uses the copied local TTS server and models in this folder.
Its isolated runtime and assets stay in this workspace; it does not read or
modify the Gemma4 project. The server binds to `127.0.0.1:18766`, separate from
Gemma4's TTS service.

LAN clients use the LiteRT Studio `/api/voice` endpoint on the host; they do not
need a local TTS runtime or model copy. The host forwards synthesis requests to
its loopback-only TTS server and returns the audio to the client.

On macOS, prepare the isolated runtime once with Python 3.11:

```sh
python3.11 scripts/setup_local_tts.py
```

Then open Live. Piper and Mengetik voice profiles are listed even before the
server starts; choose **Aktifkan Neural TTS** to launch it. Models load on
demand. LiteRT Live uses only Citra from the copied Indonesian VITS model.
macOS offline speech remains available as a fallback for other TTS features.

The virtual environment is kept under `.venv_tts/` and is ignored by git.
No files in the separate Gemma4 workspace are needed at runtime.
