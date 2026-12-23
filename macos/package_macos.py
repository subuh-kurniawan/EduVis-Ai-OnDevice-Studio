#!/usr/bin/env python3
"""Build a native-architecture macOS app bundle and unsigned DMG for testing."""

from __future__ import annotations

import hashlib
import os
import platform
import plistlib
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path, PurePosixPath


PROJECT_DIR = Path(__file__).resolve().parent.parent
APP_NAME = "EduVis Chrome On-Device AI Studio"
NODE_VERSION = "v24.24.0"
HOST_ARCH = platform.machine()
NODE_ARCH = {"arm64": "arm64", "x86_64": "x64"}.get(HOST_ARCH)
ARTIFACT_ARCH = {"arm64": "arm64", "x86_64": "x64"}.get(HOST_ARCH)
NODE_ARCHIVE = f"node-{NODE_VERSION}-darwin-{NODE_ARCH}.tar.xz" if NODE_ARCH else ""
DIST_DIR = PROJECT_DIR / "dist" / "macos"
NODE_CACHE_DIR = DIST_DIR / "cache"
DMG_PATH = DIST_DIR / (
    f"EduVis-Chrome-On-Device-AI-Studio-1.0.0-macos-{ARTIFACT_ARCH}-unsigned-test.dmg"
)
ZIP_PATH = DIST_DIR / (
    f"EduVis-Chrome-On-Device-AI-Studio-1.0.0-macos-{ARTIFACT_ARCH}-unsigned-test.zip"
)

PYTHON_314_SOURCE = Path("/Library/Frameworks/Python.framework/Versions/3.14")
PYTHON_311_CANDIDATES = (
    Path("/opt/homebrew/opt/python@3.11/Frameworks/Python.framework/Versions/3.11"),
    Path("/usr/local/opt/python@3.11/Frameworks/Python.framework/Versions/3.11"),
)


def require_architecture(binary: Path, architecture: str) -> None:
    architectures = run_checked(
        ["/usr/bin/lipo", "-archs", str(binary)],
        f"Memeriksa arsitektur {binary.name}",
    ).split()
    if architecture not in architectures:
        raise RuntimeError(
            f"{binary} tidak menyediakan arsitektur {architecture} "
            f"(tersedia: {', '.join(architectures)})."
        )


def python_311_source() -> Path:
    source = next(
        (candidate for candidate in PYTHON_311_CANDIDATES if candidate.is_dir()),
        None,
    )
    if source is None:
        expected_paths = "\n".join(str(path) for path in PYTHON_311_CANDIDATES)
        raise RuntimeError(
            f"Python 3.11 framework tidak ditemukan. Lokasi yang diperiksa:\n{expected_paths}"
        )
    return source


def run_checked(command: list[str], label: str, *, env=None) -> str:
    result = subprocess.run(
        command,
        capture_output=True,
        text=True,
        check=False,
        env=env,
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(f"{label} gagal:\n{detail or 'Perintah gagal.'}")
    return result.stdout.strip()


def download(url: str, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file():
        return
    print(f"[macos-package] Mengunduh {url}", flush=True)
    request = urllib.request.Request(url, headers={"User-Agent": "EduVisLiteRTStudio-packager"})
    with urllib.request.urlopen(request, timeout=60) as response, destination.open("wb") as output:
        shutil.copyfileobj(response, output)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def ensure_node_runtime() -> Path:
    node_root = NODE_CACHE_DIR / f"node-{NODE_VERSION}-darwin-{NODE_ARCH}"
    node_binary = node_root / "bin" / "node"
    if node_binary.is_file():
        require_architecture(node_binary, HOST_ARCH)
        return node_root

    base_url = f"https://nodejs.org/dist/{NODE_VERSION}"
    archive_path = NODE_CACHE_DIR / NODE_ARCHIVE
    checksums_path = NODE_CACHE_DIR / "SHASUMS256.txt"
    download(f"{base_url}/{NODE_ARCHIVE}", archive_path)
    download(f"{base_url}/SHASUMS256.txt", checksums_path)

    expected_hash = None
    for line in checksums_path.read_text(encoding="utf-8").splitlines():
        fields = line.split()
        if len(fields) == 2 and fields[1].lstrip("*") == NODE_ARCHIVE:
            expected_hash = fields[0]
            break
    if not expected_hash:
        raise RuntimeError(f"Checksum Node.js tidak ditemukan untuk {NODE_ARCHIVE}.")

    if sha256_file(archive_path) != expected_hash:
        archive_path.unlink(missing_ok=True)
        raise RuntimeError("Verifikasi SHA-256 Node.js gagal.")

    NODE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive_path, "r:xz") as archive:
        for member in archive.getmembers():
            path_parts = PurePosixPath(member.name).parts
            if not path_parts or path_parts[0] != f"node-{NODE_VERSION}-darwin-{NODE_ARCH}":
                continue
            relative_parts = path_parts[1:]
            if relative_parts == ("bin", "node") or (
                len(relative_parts) >= 2
                and relative_parts[0] == "lib"
                and relative_parts[-1].endswith(".dylib")
            ):
                if ".." in relative_parts or member.issym() or member.islnk():
                    raise RuntimeError(f"Arsip Node.js memiliki entri yang tidak didukung: {member.name}")
                archive.extract(member, path=NODE_CACHE_DIR, filter="data")

    if not node_binary.is_file():
        raise RuntimeError("Binary Node.js tidak ditemukan setelah arsip diekstrak.")
    require_architecture(node_binary, HOST_ARCH)
    return node_root


def copy_node_runtime(resources_dir: Path, node_root: Path) -> None:
    target = resources_dir / "runtime" / "node"
    (target / "bin").mkdir(parents=True, exist_ok=True)
    (target / "lib").mkdir(parents=True, exist_ok=True)
    shutil.copy2(node_root / "bin" / "node", target / "bin" / "node")
    for library in (node_root / "lib").glob("*.dylib"):
        shutil.copy2(library, target / "lib" / library.name)
    license_path = node_root / "LICENSE"
    if license_path.is_file():
        license_dir = resources_dir / "licenses"
        license_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(license_path, license_dir / "Node-LICENSE.txt")


def patch_python_framework(target_version_dir: Path, version: str, source_python: Path) -> None:
    library = target_version_dir / "Python"
    executable = target_version_dir / "bin" / f"python{version}"
    if not library.is_file() or not executable.is_file():
        raise RuntimeError(f"Python {version} framework tidak lengkap: {target_version_dir}")

    run_checked(
        ["/usr/bin/install_name_tool", "-id", "@rpath/Python", str(library)],
        f"Menyiapkan Python {version} framework",
    )
    dependencies = run_checked(["/usr/bin/otool", "-L", str(executable)], "Memeriksa Python")
    source_load = next(
        (
            dependency
            for line in dependencies.splitlines()[1:]
            for dependency in [line.strip().split(" (compatibility", 1)[0]]
            if "Python.framework" in dependency and dependency.endswith("/Python")
        ),
        str(source_python),
    )
    if source_load != "@rpath/Python":
        run_checked(
            [
                "/usr/bin/install_name_tool",
                "-change",
                source_load,
                "@rpath/Python",
                str(executable),
            ],
            f"Mengalihkan Python {version} ke framework terbundel",
        )

    load_commands = run_checked(["/usr/bin/otool", "-l", str(executable)], "Memeriksa Python runpath")
    if "@executable_path/.." not in load_commands:
        run_checked(
            [
                "/usr/bin/install_name_tool",
                "-add_rpath",
                "@executable_path/..",
                str(executable),
            ],
            f"Menambahkan runpath Python {version}",
        )


def complete_homebrew_framework(framework_dir: Path, version: str) -> None:
    versions_dir = framework_dir / "Versions"
    current_link = versions_dir / "Current"
    if not current_link.exists():
        current_link.symlink_to(version)

    for name in ("Python", "Resources", "Headers"):
        link = framework_dir / name
        if not link.exists() and not link.is_symlink():
            link.symlink_to(f"Versions/Current/{name}")

    resources_dir = framework_dir / "Versions" / version / "Resources"
    resources_dir.mkdir(parents=True, exist_ok=True)
    info_path = resources_dir / "Info.plist"
    info = {
        "CFBundleDevelopmentRegion": "English",
        "CFBundleExecutable": "Python",
        "CFBundleIdentifier": "org.python.python311",
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundleName": "Python311",
        "CFBundlePackageType": "FMWK",
        "CFBundleShortVersionString": "3.11",
        "CFBundleVersion": "3.11",
    }
    with info_path.open("wb") as info_file:
        plistlib.dump(info, info_file)


def copy_python_runtime(frameworks_dir: Path) -> None:
    python_311 = python_311_source()
    if not PYTHON_314_SOURCE.is_dir():
        raise RuntimeError(f"Python 3.14 framework tidak ditemukan: {PYTHON_314_SOURCE}")
    require_architecture(PYTHON_314_SOURCE / "bin" / "python3.14", HOST_ARCH)
    require_architecture(python_311 / "bin" / "python3.11", HOST_ARCH)

    python_314_framework = frameworks_dir / "Python.framework"
    python_311_framework = frameworks_dir / "Python311.framework"
    python_314_framework.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(
        PYTHON_314_SOURCE.parents[1],
        python_314_framework,
        symlinks=True,
        dirs_exist_ok=True,
    )
    shutil.copytree(
        python_311.parents[1],
        python_311_framework,
        symlinks=True,
        dirs_exist_ok=True,
    )
    python_314_target = python_314_framework / "Versions" / "3.14"
    python_311_target = python_311_framework / "Versions" / "3.11"
    complete_homebrew_framework(python_311_framework, "3.11")
    for framework in (python_314_framework, python_311_framework):
        for path in framework.rglob("*"):
            if path.is_symlink() and not path.exists():
                path.unlink()
    patch_python_framework(
        python_314_target,
        "3.14",
        PYTHON_314_SOURCE / "Python",
    )
    patch_python_framework(
        python_311_target,
        "3.11",
        python_311 / "Python",
    )


def copy_app_payload(resources_dir: Path) -> None:
    standalone = PROJECT_DIR / ".next" / "standalone"
    if not (standalone / "server.js").is_file():
        raise RuntimeError(
            "Build Next.js standalone tidak ditemukan. Jalankan `npm run build:all`."
        )

    app_root = resources_dir / "app"
    shutil.copytree(
        standalone,
        app_root,
        symlinks=True,
        dirs_exist_ok=True,
        ignore=shutil.ignore_patterns(".git"),
    )
    static_source = PROJECT_DIR / ".next" / "static"
    if static_source.is_dir():
        shutil.copytree(
            static_source,
            app_root / ".next" / "static",
            symlinks=True,
            dirs_exist_ok=True,
        )
    public_source = PROJECT_DIR / "public"
    if public_source.is_dir():
        shutil.copytree(public_source, app_root / "public", symlinks=True, dirs_exist_ok=True)

    launcher_source = PROJECT_DIR / "scripts" / "start_local.py"
    launcher_target = app_root / "scripts" / "start_local.py"
    launcher_target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(launcher_source, launcher_target)

    for name in (".env", ".env.production", ".env.production.local", ".env.local"):
        (app_root / name).unlink(missing_ok=True)

    tts_source = PROJECT_DIR / "tts_engine"
    tts_target = app_root / "tts_engine"
    if not (tts_target / ".venv_tts" / "bin").is_dir() and tts_source.is_dir():
        shutil.copytree(
            tts_source,
            tts_target,
            symlinks=True,
            dirs_exist_ok=True,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store"),
        )

    tts_python = app_root / "tts_engine" / ".venv_tts" / "bin" / "tts"
    if not tts_python.parent.is_dir():
        raise RuntimeError("Runtime TTS lokal tidak ditemukan di output standalone.")
    tts_python.write_text(
        """#!/bin/sh
set -eu
RESOURCES_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/../../../.." && pwd)"
PYTHON_HOME="$RESOURCES_DIR/../Frameworks/Python311.framework/Versions/3.11"
PYTHONPATH="$RESOURCES_DIR/app/tts_engine/.venv_tts/lib/python3.11/site-packages:$RESOURCES_DIR/app/tts_engine/TTS-Indonesia-Gratis"
export PYTHONHOME="$PYTHON_HOME"
export PYTHONPATH
exec "$PYTHON_HOME/bin/python3.11" "$RESOURCES_DIR/app/tts_engine/.venv_tts/bin/tts-entry.py" "$@"
""",
        encoding="utf-8",
    )
    tts_python.chmod(0o755)
    tts_entrypoint = tts_python.parent / "tts-entry.py"
    tts_entrypoint.write_text(
        "import sys\nfrom TTS.bin.synthesize import main\n\n"
        "if __name__ == '__main__':\n"
        "    sys.argv[0] = sys.argv[0].removesuffix('.exe')\n"
        "    sys.exit(main())\n",
        encoding="utf-8",
    )


def create_litert_launcher(resources_dir: Path) -> None:
    bin_dir = resources_dir / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    entrypoint = bin_dir / "litert-lm-entry.py"
    entrypoint.write_text(
        "import sys\nfrom litert_lm_cli.main import main\n\n"
        "if __name__ == '__main__':\n"
        "    sys.argv[0] = sys.argv[0].removesuffix('.exe')\n"
        "    sys.exit(main())\n",
        encoding="utf-8",
    )
    launcher = bin_dir / "litert-lm"
    launcher.write_text(
        """#!/bin/sh
set -eu
RESOURCES_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
PYTHON_HOME="$RESOURCES_DIR/../Frameworks/Python.framework/Versions/3.14"
export PYTHONHOME="$PYTHON_HOME"
export PYTHONPATH="$PYTHON_HOME/lib/python3.14/site-packages"
exec "$PYTHON_HOME/bin/python3.14" "$RESOURCES_DIR/bin/litert-lm-entry.py" "$@"
""",
        encoding="utf-8",
    )
    launcher.chmod(0o755)


def sign_adhoc(app_bundle: Path) -> None:
    frameworks_dir = app_bundle / "Contents" / "Frameworks"
    python_code = [
        frameworks_dir / "Python.framework/Versions/3.14/bin/python3.14",
        frameworks_dir / "Python.framework/Versions/3.14/Python",
        frameworks_dir / "Python311.framework/Versions/3.11/bin/python3.11",
        frameworks_dir / "Python311.framework/Versions/3.11/Python",
    ]
    for path in python_code:
        run_checked(
            ["/usr/bin/codesign", "--force", "--sign", "-", str(path)],
            f"Menandatangani runtime {path.name}",
        )
    for framework_name in ("Python.framework", "Python311.framework"):
        run_checked(
            [
                "/usr/bin/codesign",
                "--force",
                "--deep",
                "--sign",
                "-",
                str(frameworks_dir / framework_name),
            ],
            f"Menandatangani {framework_name}",
        )
    run_checked(
        ["/usr/bin/codesign", "--force", "--deep", "--sign", "-", str(app_bundle)],
        "Ad-hoc signing untuk paket uji",
    )
    run_checked(
        [
            "/usr/bin/codesign",
            "--verify",
            "--deep",
            "--strict",
            "--verbose=2",
            str(app_bundle),
        ],
        "Memverifikasi signature aplikasi",
    )


def build_package() -> None:
    if sys.platform != "darwin" or HOST_ARCH not in ("arm64", "x86_64"):
        raise RuntimeError(
            f"Build distribusi macOS tidak mendukung arsitektur ini: {HOST_ARCH}."
        )

    for tool in (
        "swiftc",
        "xcrun",
        "hdiutil",
        "codesign",
        "install_name_tool",
        "otool",
        "lipo",
    ):
        if not shutil.which(tool):
            raise RuntimeError(f"Tool build macOS tidak ditemukan: {tool}")

    DIST_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="litert-macos-image-") as temporary_dir:
        image_dir = Path(temporary_dir) / "image"
        image_dir.mkdir()
        app_bundle = image_dir / f"{APP_NAME}.app"

        env = os.environ.copy()
        env["LITERT_MACOS_APP_BUNDLE"] = str(app_bundle)
        env["LITERT_PORTABLE_APP"] = "1"
        env["LITERT_SKIP_ADHOC_SIGN"] = "1"
        run_checked(
            [sys.executable, str(PROJECT_DIR / "macos" / "build_macos_app.py")],
            "Membangun shell macOS",
            env=env,
        )

        resources_dir = app_bundle / "Contents" / "Resources"
        frameworks_dir = app_bundle / "Contents" / "Frameworks"
        node_root = ensure_node_runtime()
        copy_node_runtime(resources_dir, node_root)
        copy_python_runtime(frameworks_dir)
        copy_app_payload(resources_dir)
        create_litert_launcher(resources_dir)

        readme = image_dir / "README-First-Run.txt"
        readme.write_text(
            f"""EduVis Chrome On-Device AI Studio — macOS {ARTIFACT_ARCH} (uji unsigned)

Instalasi:
1. Seret aplikasi ke folder Applications.
2. Buka aplikasi. Paket uji ini belum ditandatangani dengan Developer ID.
3. Jika macOS menolak pembukaan, gunakan klik kanan > Open hanya jika Anda
   mempercayai paket ini.
4. Chrome Built-in On-Device AI adalah backend utama. LiteRT-LM bersifat
   opsional untuk fallback model lokal.

Model data pengguna disimpan terpisah dari aplikasi.
""",
            encoding="utf-8",
        )
        applications_link = image_dir / "Applications"
        applications_link.symlink_to("/Applications")

        sign_adhoc(app_bundle)
        run_checked(
            [
                "/usr/bin/hdiutil",
                "create",
                "-volname",
                APP_NAME,
                "-srcfolder",
                str(image_dir),
                "-ov",
                "-format",
                "UDZO",
                str(DMG_PATH),
            ],
            "Membuat DMG unsigned",
        )
        run_checked(["/usr/bin/hdiutil", "verify", str(DMG_PATH)], "Memverifikasi DMG")
        run_checked(
            [
                "/usr/bin/ditto",
                "-c",
                "-k",
                "--sequesterRsrc",
                "--keepParent",
                str(app_bundle),
                str(ZIP_PATH),
            ],
            "Membuat ZIP portable macOS",
        )

    checksum = sha256_file(DMG_PATH)
    zip_checksum = sha256_file(ZIP_PATH)
    (DIST_DIR / "SHA256SUMS.txt").write_text(
        f"{checksum}  {DMG_PATH.name}\n"
        f"{zip_checksum}  {ZIP_PATH.name}\n",
        encoding="utf-8",
    )
    print(f"[macos-package] DMG siap: {DMG_PATH}", flush=True)


if __name__ == "__main__":
    try:
        build_package()
    except Exception as error:
        print(f"[macos-package] ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)
