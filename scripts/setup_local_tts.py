#!/usr/bin/env python3
"""Create an isolated Python 3.11 runtime for the local Live TTS engine."""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import venv
import zipfile
from pathlib import Path, PurePosixPath


SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
ENGINE_DIR = Path(
    os.environ.get("LITERT_TTS_DATA_DIR", str(ROOT_DIR / "tts_engine"))
).expanduser()
VENV_DIR = ENGINE_DIR / ".venv_tts"
SETUP_MARKER = VENV_DIR / ".eduvis-tts-setup-complete"
TTS_SOURCE_COMMIT = "9e8dbdc46d95d78e20c5cd750e6b63ed3c3abfb3"
TTS_SOURCE_ARCHIVE_URL = (
    "https://github.com/drat/TTS-Indonesia-Gratis/archive/"
    f"{TTS_SOURCE_COMMIT}.zip"
)
TTS_SOURCE_ARCHIVE_SHA256 = "367c364df126f497898c339404e76abfaff2481fd41b365d6fe91099d78ba523"
VITS_MODEL_URL = (
    "https://github.com/Wikidepia/indonesian-tts/releases/download/v1.2/"
    "checkpoint_1260000-inference.pth"
)
VITS_MODEL_SHA256 = "399e41d1e2a704056b96b82692dd7d0fa3cc351ea20d277f534f7a656522eb74"
PIPER_REPOSITORY = "okasi/piper-indonesian-news-tts-onnx-q8"
PIPER_REVISION = "2115c4b78e65fa224cb5aac1aad73f9e054a7f23"
PIPER_MODEL_NAME = "id_ID-news_tts-medium-q8.onnx"
PIPER_MODEL_SHA256 = "cb18ababdd66fd6562b4b8b5c186865d6122a0ade0755c8483c44467f3dacf27"
PIPER_CONFIG_SHA256 = "1ef677072668a5e172e0759b1d3871f129009d1167f093325a17607f7add5ad7"
REQUIREMENTS_FILE = Path(
    os.environ.get(
        "LITERT_TTS_REQUIREMENTS_FILE",
        str(ROOT_DIR / "tts_engine" / "requirements-live.txt"),
    )
).expanduser()
REQUIRED_MODELS = (
    ENGINE_DIR / "models" / "piper" / "id_ID-news_tts-medium-q8.onnx",
    ENGINE_DIR / "models" / "piper" / "id_ID-news_tts-medium-q8.onnx.json",
    ENGINE_DIR / "models" / "tts_indonesia" / "checkpoint_1260000-inference.pth",
    ENGINE_DIR / "TTS-Indonesia-Gratis" / "LICENSE",
    ENGINE_DIR / "TTS-Indonesia-Gratis" / "g2p_id" / "data" / "config.json",
    ENGINE_DIR / "TTS-Indonesia-Gratis" / "g2p_id" / "data" / "speakers.pth",
    ENGINE_DIR / "TTS-Indonesia-Gratis" / "g2p_id" / "model" / "bert_pron.onnx",
)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def download_verified_file(
    url: str,
    destination: Path,
    expected_sha256: str,
    expected_size: int | None = None,
) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file() and sha256_file(destination) == expected_sha256:
        print(f"Aset sudah tersedia: {destination.name}", flush=True)
        return

    temporary_path = destination.with_name(f"{destination.name}.part")
    temporary_path.unlink(missing_ok=True)
    print(f"Mengunduh {destination.name} dari sumber terverifikasi...", flush=True)
    digest = hashlib.sha256()
    downloaded = 0
    last_report = 0
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "EduVis-Chrome-OnDevice-TTS-Setup"},
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            content_length = response.headers.get("Content-Length")
            total = int(content_length) if content_length and content_length.isdigit() else None
            if expected_size is not None and total is not None and total != expected_size:
                raise RuntimeError(
                    f"Ukuran sumber {destination.name} berubah "
                    f"(diharapkan {expected_size}, diterima {total} byte)."
                )
            with temporary_path.open("wb") as output:
                while block := response.read(1024 * 1024):
                    output.write(block)
                    digest.update(block)
                    downloaded += len(block)
                    if downloaded - last_report >= 25 * 1024 * 1024:
                        progress = (
                            f"{downloaded // (1024 * 1024)} MB"
                            if total is None
                            else f"{downloaded * 100 // total}%"
                        )
                        print(f"{destination.name}: {progress}", flush=True)
                        last_report = downloaded

        if expected_size is not None and downloaded != expected_size:
            raise RuntimeError(
                f"Unduhan {destination.name} terpotong "
                f"(diharapkan {expected_size}, diterima {downloaded} byte)."
            )
        if digest.hexdigest() != expected_sha256:
            raise RuntimeError(f"Verifikasi SHA-256 {destination.name} gagal.")
        os.replace(temporary_path, destination)
    finally:
        temporary_path.unlink(missing_ok=True)

    print(f"Unduhan terverifikasi: {destination.name}", flush=True)


def source_is_ready(source_dir: Path) -> bool:
    required = (
        source_dir / "LICENSE",
        source_dir / "g2p_id" / "data" / "config.json",
        source_dir / "g2p_id" / "data" / "speakers.pth",
        source_dir / "g2p_id" / "model" / "bert_pron.onnx",
    )
    return all(path.is_file() for path in required)


def download_tts_source() -> None:
    source_dir = ENGINE_DIR / "TTS-Indonesia-Gratis"
    if source_is_ready(source_dir):
        return
    if source_dir.exists():
        raise RuntimeError(
            f"Source TTS lokal tidak lengkap: {source_dir}. "
            "Periksa folder tersebut sebelum mengulang setup."
        )

    ENGINE_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".tts-source-", dir=ENGINE_DIR) as temp_dir:
        temp_root = Path(temp_dir)
        archive_path = temp_root / "source.zip"
        download_verified_file(
            TTS_SOURCE_ARCHIVE_URL,
            archive_path,
            TTS_SOURCE_ARCHIVE_SHA256,
            expected_size=4_103_286,
        )
        extracted_dir = temp_root / "source"
        extracted_dir.mkdir()
        expected_prefix = f"TTS-Indonesia-Gratis-{TTS_SOURCE_COMMIT}"
        with zipfile.ZipFile(archive_path) as archive:
            for member in archive.infolist():
                member_path = PurePosixPath(member.filename)
                if (
                    not member_path.parts
                    or member_path.parts[0] != expected_prefix
                    or ".." in member_path.parts
                    or "\\" in member.filename
                ):
                    raise RuntimeError(
                        f"Arsip source TTS memiliki path yang tidak valid: {member.filename}"
                    )
                relative_parts = member_path.parts[1:]
                if not relative_parts:
                    continue
                unix_mode = member.external_attr >> 16
                if unix_mode & 0o170000 == 0o120000:
                    raise RuntimeError(
                        f"Arsip source TTS memiliki symlink yang tidak didukung: {member.filename}"
                    )
                target = extracted_dir.joinpath(*relative_parts)
                if not target.resolve().is_relative_to(extracted_dir.resolve()):
                    raise RuntimeError(
                        f"Arsip source TTS memiliki path yang tidak valid: {member.filename}"
                    )
                if member.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(member) as source, target.open("wb") as output:
                        shutil.copyfileobj(source, output)

        extracted_source = extracted_dir
        if not source_is_ready(extracted_source):
            raise RuntimeError("Arsip source TTS tidak berisi file runtime yang diperlukan.")
        os.replace(extracted_source, source_dir)
    print(f"Source TTS terpasang di {source_dir}", flush=True)


def download_tts_assets() -> None:
    download_tts_source()
    download_verified_file(
        VITS_MODEL_URL,
        ENGINE_DIR / "models" / "tts_indonesia" / "checkpoint_1260000-inference.pth",
        VITS_MODEL_SHA256,
        expected_size=345_999_149,
    )
    piper_base_url = (
        f"https://huggingface.co/{PIPER_REPOSITORY}/resolve/{PIPER_REVISION}"
    )
    download_verified_file(
        f"{piper_base_url}/{PIPER_MODEL_NAME}",
        ENGINE_DIR / "models" / "piper" / PIPER_MODEL_NAME,
        PIPER_MODEL_SHA256,
        expected_size=16_511_319,
    )
    piper_config = f"{PIPER_MODEL_NAME}.json"
    download_verified_file(
        f"{piper_base_url}/{piper_config}",
        ENGINE_DIR / "models" / "piper" / piper_config,
        PIPER_CONFIG_SHA256,
        expected_size=5_050,
    )


VALIDATION_SCRIPT = """
import importlib.util
import os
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

tts_cli = Path(sys.executable).parent / ("tts.exe" if os.name == "nt" else "tts")
if not tts_cli.is_file():
    print("The TTS command-line entry point was not installed: " + str(tts_cli))
    sys.exit(1)

from g2p_id import G2P
G2P()
print("Local TTS, ASR and Indonesian G2P runtime ready: " + sys.executable)
"""


def venv_environment() -> dict[str, str]:
    environment = os.environ.copy()
    environment.pop("PYTHONHOME", None)
    environment.pop("PYTHONPATH", None)
    return environment


def validate_runtime(python_executable: Path, quiet: bool = False) -> int:
    options = (
        {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        if quiet
        else {}
    )
    result = subprocess.run(
        [
            str(python_executable),
            "-c",
            VALIDATION_SCRIPT,
            str(ENGINE_DIR),
        ],
        env=venv_environment(),
        check=False,
        **options,
    )
    return result.returncode


def write_setup_marker() -> None:
    temporary_marker = SETUP_MARKER.with_suffix(".tmp")
    temporary_marker.write_text("verified\n", encoding="utf-8")
    os.replace(temporary_marker, SETUP_MARKER)


def main() -> int:
    if sys.version_info[:2] != (3, 11):
        print(
            "Gunakan Python 3.11 untuk menyiapkan TTS, contoh: "
            "python3.11 scripts/setup_local_tts.py",
            file=sys.stderr,
        )
        return 2

    if not REQUIREMENTS_FILE.is_file():
        print(f"File dependency tidak ditemukan: {REQUIREMENTS_FILE}", file=sys.stderr)
        return 1

    SETUP_MARKER.unlink(missing_ok=True)
    download_tts_assets()
    missing_models = [str(path) for path in REQUIRED_MODELS if not path.is_file()]
    if missing_models:
        print("Model TTS belum lengkap setelah unduhan:", file=sys.stderr)
        print("\n".join(f"- {path}" for path in missing_models), file=sys.stderr)
        return 1

    python_executable = (
        VENV_DIR / "Scripts" / "python.exe"
        if os.name == "nt"
        else VENV_DIR / "bin" / "python3"
    )
    if not python_executable.is_file():
        print(f"Membuat virtualenv TTS terisolasi di {VENV_DIR}")
        venv.EnvBuilder(with_pip=True).create(VENV_DIR)

    if validate_runtime(python_executable, quiet=True) == 0:
        print("Runtime TTS terpasang dan sudah tervalidasi.")
        write_setup_marker()
        return 0

    subprocess.run(
        [
            str(python_executable),
            "-m",
            "pip",
            "install",
            "--no-cache-dir",
            "--disable-pip-version-check",
            "-r",
            str(REQUIREMENTS_FILE),
        ],
        env=venv_environment(),
        check=True,
    )

    validation_result = validate_runtime(python_executable)
    if validation_result == 0:
        write_setup_marker()
    return validation_result


if __name__ == "__main__":
    raise SystemExit(main())
