#!/usr/bin/env python3
"""
Compiles `macos/EduVisStudio.swift` into the native EduVis Chrome On-Device AI Studio app
bundle (`EduVis On-Device.app`) with a generated macOS .icns icon, full Info.plist
permissions (Camera, Microphone, Speech, Local Network), and ad-hoc codesign.
"""
import os
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent.parent
SWIFT_SOURCE = PROJECT_DIR / "macos" / "EduVisStudio.swift"
APP_NAME = "EduVis Chrome On-Device AI Studio"
APP_BUNDLE = Path(
    os.environ.get(
        "EDUVIS_MACOS_APP_BUNDLE",
        str(PROJECT_DIR / "EduVis On-Device.app"),
    )
)
EXECUTABLE_NAME = "EduVisStudio"
PORTABLE_APP = os.environ.get("EDUVIS_PORTABLE_APP") == "1"

ICON_GEN_SWIFT = r"""
import Cocoa

let outDir = CommandLine.arguments[1]
let sourcePath = CommandLine.arguments[2]
guard let sourceImage = NSImage(contentsOfFile: sourcePath) else {
    fatalError("Tidak dapat memuat ikon EduVis: \(sourcePath)")
}
let sizes: [(Int, String)] = [
    (16, "icon_16x16.png"),
    (32, "icon_16x16@2x.png"),
    (32, "icon_32x32.png"),
    (64, "icon_32x32@2x.png"),
    (128, "icon_128x128.png"),
    (256, "icon_128x128@2x.png"),
    (256, "icon_256x256.png"),
    (512, "icon_256x256@2x.png"),
    (512, "icon_512x512.png"),
    (1024, "icon_512x512@2x.png"),
]

for (px, filename) in sizes {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: px,
        pixelsHigh: px,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let rect = NSRect(x: 0, y: 0, width: px, height: px)
    sourceImage.draw(in: rect, from: .zero, operation: .copy, fraction: 1.0)

    NSGraphicsContext.restoreGraphicsState()
    if let png = rep.representation(using: .png, properties: [:]) {
        let dest = URL(fileURLWithPath: outDir).appendingPathComponent(filename)
        try png.write(to: dest)
    }
}
"""


def run_checked(cmd, label):
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        detail = (res.stderr or res.stdout).strip()
        raise RuntimeError(f"{label} gagal:\n{detail}")
    return res.stdout.strip()


def build_app():
    swiftc = shutil.which("swiftc")
    swift = shutil.which("swift")
    xcrun = shutil.which("xcrun")
    iconutil = shutil.which("iconutil")
    codesign = shutil.which("codesign")

    if not swiftc or not xcrun:
        raise RuntimeError("Xcode Command Line Tools (`swiftc` / `xcrun`) tidak ditemukan.")

    sdk_path = run_checked([xcrun, "--show-sdk-path", "--sdk", "macosx"], "Deteksi macOS SDK")
    arch = platform.machine() or "arm64"
    target_triple = f"{arch}-apple-macosx13.0"
    module_cache = Path(tempfile.gettempdir()) / "eduvis-studio-swift-cache"
    module_cache.mkdir(parents=True, exist_ok=True)

    contents_dir = APP_BUNDLE / "Contents"
    macos_dir = contents_dir / "MacOS"
    resources_dir = contents_dir / "Resources"
    macos_dir.mkdir(parents=True, exist_ok=True)
    resources_dir.mkdir(parents=True, exist_ok=True)

    # 1. Generate native .icns icon
    icns_path = resources_dir / f"{EXECUTABLE_NAME}.icns"
    if swift and iconutil:
        with tempfile.TemporaryDirectory() as tmp:
            iconset = Path(tmp) / "AppIcon.iconset"
            iconset.mkdir()
            gen_script = Path(tmp) / "gen_icon.swift"
            gen_script.write_text(ICON_GEN_SWIFT, encoding="utf-8")
            run_checked(
                [
                    swift,
                    "-sdk",
                    sdk_path,
                    "-target",
                    target_triple,
                    "-module-cache-path",
                    str(module_cache),
                    str(gen_script),
                    str(iconset),
                    str(PROJECT_DIR / "public" / "eduvis-icon.png"),
                ],
                "Membuat PNG iconset",
            )
            run_checked(
                [iconutil, "-c", "icns", str(iconset), "-o", str(icns_path)],
                "Mengompilasi .icns",
            )

    # 2. Compile Swift binary
    binary_path = macos_dir / EXECUTABLE_NAME
    print(f"[macos-build] Mengompilasi {SWIFT_SOURCE.name} ({target_triple})...", flush=True)
    run_checked(
        [
            swiftc,
            "-sdk",
            sdk_path,
            "-target",
            target_triple,
            "-module-cache-path",
            str(module_cache),
            "-O",
            str(SWIFT_SOURCE),
            "-framework",
            "Cocoa",
            "-framework",
            "WebKit",
            "-framework",
            "CoreImage",
            "-o",
            str(binary_path),
        ],
        "Kompilasi Swift native macOS",
    )

    # 3. Write Info.plist
    info_plist = {
        "CFBundleDevelopmentRegion": "id",
        "CFBundleDisplayName": APP_NAME,
        "CFBundleExecutable": EXECUTABLE_NAME,
        "CFBundleIconFile": f"{EXECUTABLE_NAME}.icns",
        "CFBundleIdentifier": "com.eduvis.studio",
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundleName": APP_NAME,
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": "1.0.0",
        "CFBundleVersion": datetime.now().strftime("%Y%m%d%H%M%S"),
        "LSMinimumSystemVersion": "13.0",
        "NSHighResolutionCapable": True,
        "NSQuitAlwaysKeepsWindows": False,
        "NSCameraUsageDescription": "EduVis On-Device menggunakan kamera lokal untuk analisis Vision & OCR dan mode Gemini Live.",
        "NSMicrophoneUsageDescription": "EduVis On-Device menggunakan mikrofon lokal untuk mode percakapan suara Gemini Live.",
        "NSSpeechRecognitionUsageDescription": "EduVis On-Device mengubah suara menjadi teks secara lokal pada mode Gemini Live.",
        "NSLocalNetworkUsageDescription": "EduVis On-Device membagikan server lokal ke perangkat lain (HP/Tablet/Laptop) di jaringan Wi-Fi yang sama.",
        "NSAppTransportSecurity": {
            "NSAllowsLocalNetworking": True,
            "NSAllowsArbitraryLoadsInWebContent": True,
        },
        "EduVisWebPort": 47832,
        "EduVisHttpsPort": 3444,
    }
    if PORTABLE_APP:
        info_plist["EduVisPortableBundle"] = True
    else:
        info_plist["EduVisProjectDirectory"] = str(PROJECT_DIR)
        info_plist["EduVisPythonExecutable"] = sys.executable
    with (contents_dir / "Info.plist").open("wb") as f:
        plistlib.dump(info_plist, f)

    # 4. Strip extended attributes & ad-hoc codesign
    xattr = shutil.which("xattr")
    if xattr:
        subprocess.run([xattr, "-cr", str(APP_BUNDLE)], check=False)
    if codesign and os.environ.get("EDUVIS_SKIP_ADHOC_SIGN") != "1":
        run_checked(
            [codesign, "--force", "--deep", "--sign", "-", str(APP_BUNDLE)],
            "Ad-hoc codesign EduVis On-Device.app",
        )

    os.utime(APP_BUNDLE, None)
    print(f"[macos-build] ✅ Berhasil membangun {APP_BUNDLE}", flush=True)


if __name__ == "__main__":
    try:
        build_app()
    except Exception as exc:
        print(f"[macos-build] ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
