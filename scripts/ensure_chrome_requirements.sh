#!/usr/bin/env bash
set -euo pipefail

# Memastikan flags Chrome Built-in AI di Local State aktif dan mengecek apakah
# bobot model on-device (weights.bin) sudah tersedia di profil Chrome aktif.
# Output ke stdout: baris terakhir "NEEDS_SETUP=0" atau "NEEDS_SETUP=1"

CHROME_BIN=""
CHROME_PROC=""
USER_DATA_DIR=""

detect_chrome() {
    local candidates=(
        "/Applications/Google Chrome Dev.app/Contents/MacOS/Google Chrome Dev:Google Chrome Dev:$HOME/Library/Application Support/Google/Chrome Dev"
        "$HOME/Applications/Google Chrome Dev.app/Contents/MacOS/Google Chrome Dev:Google Chrome Dev:$HOME/Library/Application Support/Google/Chrome Dev"
        "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary:Google Chrome Canary:$HOME/Library/Application Support/Google/Chrome Canary"
        "$HOME/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary:Google Chrome Canary:$HOME/Library/Application Support/Google/Chrome Canary"
        "/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta:Google Chrome Beta:$HOME/Library/Application Support/Google/Chrome Beta"
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome:Google Chrome:$HOME/Library/Application Support/Google/Chrome"
        "$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome:Google Chrome:$HOME/Library/Application Support/Google/Chrome"
    )
    for item in "${candidates[@]}"; do
        IFS=":" read -r bin proc udir <<< "$item"
        if [ -x "$bin" ]; then
            CHROME_BIN="$bin"
            CHROME_PROC="$proc"
            USER_DATA_DIR="$udir"
            return 0
        fi
    done
    return 1
}

if ! detect_chrome; then
    echo "NEEDS_SETUP=0"
    exit 0
fi

mkdir -p "$USER_DATA_DIR"
LOCAL_STATE="${USER_DATA_DIR}/Local State"

MODEL_FOUND=0
MODEL_DIR="${USER_DATA_DIR}/OptGuideOnDeviceModel"
if [ -d "$MODEL_DIR" ]; then
    WEIGHTS_FILE="$(find "$MODEL_DIR" -name "weights.bin" -type f 2>/dev/null | head -n 1 || true)"
    if [ -n "$WEIGHTS_FILE" ]; then
        MODEL_FOUND=1
    fi
fi

FLAGS_MISSING=$(python3 - "$LOCAL_STATE" << 'PYEOF'
import json, os, sys

local_state_path = sys.argv[1]
required_flags = [
    "built-in-ai-mtp@1",
    "prompt-api-sampling-mode@1",
    "prompt-api-thinking-mode@1",
    "prompt-api-tool-use@1",
    "writer-api@1",
    "rewriter-api@1",
    "proofreader-api@1",
    "enable-unsafe-webgpu@1",
    "gemma4-for-built-in-ai@1",
]
if not os.path.exists(local_state_path):
    print("1")
    sys.exit(0)
try:
    with open(local_state_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    existing = data.get("browser", {}).get("enabled_labs_experiments", [])
    if not isinstance(existing, list):
        existing = []
    missing = [fl for fl in required_flags if fl not in existing]
    print("1" if missing else "0")
except Exception:
    print("1")
PYEOF
)

if [ "$FLAGS_MISSING" = "1" ]; then
    echo "⚙️  Mengaktifkan flags Chrome Built-in AI di Local State..." >&2
    if pgrep -f "$CHROME_BIN" >/dev/null 2>&1; then
        echo "⏳ Menutup sementara ${CHROME_PROC} agar konfigurasi Local State tersimpan..." >&2
        osascript -e "tell application \"${CHROME_PROC}\" to quit" 2>/dev/null || pkill -f "$CHROME_BIN" || true
        for _ in $(seq 1 20); do
            if ! pgrep -f "$CHROME_BIN" >/dev/null 2>&1; then
                break
            fi
            sleep 0.5
        done
    fi

    python3 - "$LOCAL_STATE" << 'PYEOF'
import json, os, shutil, sys

local_state_path = sys.argv[1]
required_flags = [
    "built-in-ai-mtp@1",
    "prompt-api-sampling-mode@1",
    "prompt-api-thinking-mode@1",
    "prompt-api-tool-use@1",
    "writer-api@1",
    "rewriter-api@1",
    "proofreader-api@1",
    "enable-unsafe-webgpu@1",
    "gemma4-for-built-in-ai@1",
]

data = {}
if os.path.exists(local_state_path):
    shutil.copy2(local_state_path, local_state_path + ".bak")
    with open(local_state_path, "r", encoding="utf-8") as f:
        data = json.load(f)

browser = data.setdefault("browser", {})
existing = browser.get("enabled_labs_experiments", [])
if not isinstance(existing, list):
    existing = []

req_prefixes = {f.split("@")[0] for f in required_flags}
filtered = [item for item in existing if item.split("@")[0] not in req_prefixes]
browser["enabled_labs_experiments"] = filtered + [f for f in required_flags if f not in filtered]

with open(local_state_path, "w", encoding="utf-8") as f:
    json.dump(data, f, separators=(",", ":"))
PYEOF
fi

if [ "$FLAGS_MISSING" = "1" ] || [ "$MODEL_FOUND" -eq 0 ]; then
    echo "NEEDS_SETUP=1"
else
    echo "NEEDS_SETUP=0"
fi
