#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

PORT=47831
HTTPS_PORT=3443
URL="http://127.0.0.1:${PORT}"
HTTPS_LOCAL_URL="https://127.0.0.1:${HTTPS_PORT}"
LOG_FILE="/tmp/openui-ondevice.log"
WIFI_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "")

if [ ! -d "node_modules" ]; then
    echo "📦 Memasang dependensi npm..."
    npm install
fi

is_port_listening() {
    lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

is_server_ready() {
    curl --silent --output /dev/null --max-time 2 "$URL" 2>/dev/null \
        && curl --silent --insecure --output /dev/null --max-time 2 "$HTTPS_LOCAL_URL" 2>/dev/null
}

if is_port_listening "$PORT" && ! is_server_ready; then
    echo "🔄 Menghentikan proses server lama di port ${PORT} agar HTTPS LAN aktif..."
    OLD_PIDS=$(lsof -t -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)
    if [ -n "$OLD_PIDS" ]; then
        kill $OLD_PIDS 2>/dev/null || true
        for _ in $(seq 1 10); do
            if ! is_port_listening "$PORT"; then
                break
            fi
            sleep 0.5
        done
    fi
fi

if ! is_port_listening "$PORT"; then
    echo "🚀 Menyalakan OpenUi-Ondevice (Host + HTTPS LAN Relay)..."
    nohup python3 scripts/start_local.py --share --dev --web-only --port "$PORT" --https-port "$HTTPS_PORT" >"$LOG_FILE" 2>&1 </dev/null &
    SERVER_PID=$!

    READY=0
    for _ in $(seq 1 45); do
        if ! kill -0 "$SERVER_PID" 2>/dev/null; then
            echo "❌ Server gagal menyala. Log terakhir (${LOG_FILE}):"
            tail -n 20 "$LOG_FILE" 2>/dev/null || true
            exit 1
        fi
        if is_server_ready; then
            READY=1
            break
        fi
        sleep 1
    done

    if [ "$READY" -ne 1 ]; then
        echo "❌ Timeout menunggu server di ${URL} / ${HTTPS_LOCAL_URL}. Log terakhir (${LOG_FILE}):"
        tail -n 20 "$LOG_FILE" 2>/dev/null || true
        exit 1
    fi
elif ! is_server_ready; then
    echo "⚠️  Port ${PORT} sudah dipakai, tetapi layanan HTTP/HTTPS (${HTTPS_LOCAL_URL}) belum lengkap."
    echo "   Hentikan proses lama di port ${PORT} terlebih dahulu agar HTTPS LAN aktif."
    exit 1
fi

echo "💻 Host Chrome AI : ${URL}"
echo "🔒 HTTPS Lokal    : ${HTTPS_LOCAL_URL}"
if [ -n "$WIFI_IP" ]; then
    echo "📱 Klien LAN (HP) : https://${WIFI_IP}:${HTTPS_PORT}"
fi

NEEDS_SETUP=0
if [ -f "scripts/ensure_chrome_requirements.sh" ]; then
    SETUP_OUT=$(bash scripts/ensure_chrome_requirements.sh || true)
    if echo "$SETUP_OUT" | grep -q "NEEDS_SETUP=1"; then
        NEEDS_SETUP=1
    fi
fi

CHROME_APP=""
for cand in \
    "/Applications/Google Chrome Dev.app" \
    "/Applications/Google Chrome.app" \
    "/Applications/Google Chrome Canary.app" \
    "$HOME/Applications/Google Chrome Dev.app" \
    "$HOME/Applications/Google Chrome.app" \
    "$HOME/Applications/Google Chrome Canary.app"; do
    if [ -d "$cand" ]; then
        CHROME_APP="$cand"
        break
    fi
done

AI_FEATURES="OptimizationGuideOnDeviceModel:compatible_on_device_performance_classes/*,OptimizationGuideManifestBroker,OnDeviceModelConversationBackend,PromptAPIForGeminiNano,PromptAPIMultimodalInput,AIPromptAPIParams,AIPromptAPIThinkingMode,AIPromptAPIToolUse,AISummarizationAPI,AIWriterAPI,AIRewriterAPI,AIProofreadingAPI,Gemma4ForBuiltInAI,EnableWebGPU"

TARGET_URLS=("$URL")
if [ "$NEEDS_SETUP" -eq 1 ]; then
    echo "⚡ Requirement Chrome On-Device AI belum lengkap — membuka halaman cek & auto-download model..."
    TARGET_URLS+=("${URL}/cek-requirement-chrome.html?autodownload=1")
fi

if [ -n "$CHROME_APP" ]; then
    if pgrep -f "$CHROME_APP/Contents/MacOS/" >/dev/null 2>&1; then
        echo "ℹ️  Chrome sudah berjalan — membuka tab di profil default (restart Chrome jika flag AI belum aktif)."
    fi
    open -a "$CHROME_APP" "${TARGET_URLS[@]}" --args \
        "--enable-features=$AI_FEATURES" \
        --optimization-guide-on-device-model-execution-eval=1 \
        --enable-unsafe-webgpu \
        --ignore-gpu-blocklist
else
    open "$URL"
fi
