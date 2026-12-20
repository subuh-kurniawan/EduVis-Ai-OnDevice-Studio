#!/usr/bin/env python3
"""Create an isolated Python 3.11 runtime for the local Live TTS engine."""

from __future__ import annotations

import os
import subprocess
import sys
import venv
from pathlib import Path


SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
ENGINE_DIR = Path(
    os.environ.get("LITERT_TTS_DATA_DIR", str(ROOT_DIR / "tts_engine"))
).expanduser()
VENV_DIR = ENGINE_DIR / ".venv_tts"
REQUIREMENTS_FILE = Path(
    os.environ.get(
        "LITERT_TTS_REQUIREMENTS_FILE",
        str(ROOT_DIR / "tts_engine" / "requirements-live.txt"),
    )
).expanduser()
REQUIRED_MODELS = (
    ENGINE_DIR / "models" / "piper" / "id_ID-news_tts-medium-q8.onnx",
    ENGINE_DIR / "models" / "piper" / "id_ID-news_tts-medium-q8.onnx.json",
    ENGINE_DIR / "models" / "mengetik_voice_id_onnx" / "bundle.json",
    ENGINE_DIR / "models" / "tts_indonesia" / "checkpoint_1260000-inference.pth",
    ENGINE_DIR / "TTS-Indonesia-Gratis" / "config.json",
    ENGINE_DIR / "TTS-Indonesia-Gratis" / "g2p_id" / "data" / "speakers.pth",
    ENGINE_DIR / "TTS-Indonesia-Gratis" / "g2p_id" / "model" / "bert_pron.onnx",
)


def main() -> int:
    if sys.version_info[:2] != (3, 11):
        print(
            "Gunakan Python 3.11 untuk menyiapkan TTS, contoh: "
            "python3.11 scripts/setup_local_tts.py",
            file=sys.stderr,
        )
        return 2

    missing_models = [str(path) for path in REQUIRED_MODELS if not path.is_file()]
    if missing_models:
        print("Model TTS belum lengkap:", file=sys.stderr)
        print("\n".join(f"- {path}" for path in missing_models), file=sys.stderr)
        return 1

    if not REQUIREMENTS_FILE.is_file():
        print(f"File dependency tidak ditemukan: {REQUIREMENTS_FILE}", file=sys.stderr)
        return 1

    python_executable = (
        VENV_DIR / "Scripts" / "python.exe"
        if os.name == "nt"
        else VENV_DIR / "bin" / "python3"
    )
    if not python_executable.is_file():
        print(f"Membuat virtualenv TTS terisolasi di {VENV_DIR}")
        venv.EnvBuilder(with_pip=True).create(VENV_DIR)

    subprocess.run(
        [
            str(python_executable),
            "-m",
            "pip",
            "install",
            "--disable-pip-version-check",
            "-r",
            str(REQUIREMENTS_FILE),
        ],
        check=True,
    )

    validation_script = """
import importlib.util
import sys
from pathlib import Path

engine_dir = Path(sys.argv[1])
sys.path.insert(0, str(engine_dir / "TTS-Indonesia-Gratis"))
modules = (
    "numpy", "onnxruntime", "sherpa_onnx", "piper", "scipy", "sentencepiece",
    "sacremoses", "nltk", "torch", "TTS",
)
missing = [name for name in modules if importlib.util.find_spec(name) is None]
if missing:
    print("Missing runtime modules: " + ", ".join(missing))
    sys.exit(1)

from g2p_id import G2P
G2P()
print("Local TTS, ASR and Indonesian G2P runtime ready: " + sys.executable)
"""
    validation = subprocess.run(
        [
            str(python_executable),
            "-c",
            validation_script,
            str(ENGINE_DIR),
        ],
        check=False,
    )
    return validation.returncode


if __name__ == "__main__":
    raise SystemExit(main())
