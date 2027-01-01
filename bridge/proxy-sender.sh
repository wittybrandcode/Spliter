#!/usr/bin/env bash
# SPLITER Live Low-Latency Proxy Sender (NDI / RTSP / V4L2 -> MJPEG/JPEG Proxy Hub)
# Usage:
#   ./bridge/proxy-sender.sh "CAM-1" 1 "http://127.0.0.1:8080"
#
# Optional env vars:
#   BRIDGE_API_TOKEN="your-token"   # Required when bridge token auth is enabled
#   PROXY_INPUT_FORMAT="libndi_newtek"  # libndi_newtek | rtsp | v4l2 | file
#   PROXY_WIDTH=640
#   PROXY_HEIGHT=360
#   PROXY_FPS=15

set -euo pipefail

SOURCE_NAME="${1:?Usage: $0 <SOURCE_NAME_OR_URL> <SLOT_ID> [BRIDGE_URL]}"
SLOT_ID="${2:?Usage: $0 <SOURCE_NAME_OR_URL> <SLOT_ID> [BRIDGE_URL]}"
BRIDGE_URL="${3:-http://127.0.0.1:8080}"
INPUT_FMT="${PROXY_INPUT_FORMAT:-libndi_newtek}"
WIDTH="${PROXY_WIDTH:-640}"
HEIGHT="${PROXY_HEIGHT:-360}"
FPS="${PROXY_FPS:-15}"

SLEEP_SEC="$(node -e "console.log(Math.max(0.04, (1 / Math.max(1, Number(process.argv[1]) || 15))).toFixed(3))" "$FPS")"

TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

AUTH_ARGS=()
if [[ -n "${BRIDGE_API_TOKEN:-}" ]]; then
  AUTH_ARGS=(-H "Authorization: Bearer ${BRIDGE_API_TOKEN}")
fi

echo "[proxy] Streaming '${SOURCE_NAME}' (${INPUT_FMT}) -> ${BRIDGE_URL}/api/v1/proxy/${SLOT_ID} (${WIDTH}x${HEIGHT} @ ${FPS}fps)"

if [[ "$INPUT_FMT" == "rtsp" ]]; then
  INPUT_ARGS=(-rtsp_transport tcp -i "$SOURCE_NAME")
elif [[ "$INPUT_FMT" == "file" ]]; then
  INPUT_ARGS=(-stream_loop -1 -re -i "$SOURCE_NAME")
else
  INPUT_ARGS=(-f "$INPUT_FMT" -i "$SOURCE_NAME")
fi

ffmpeg -hide_banner -loglevel error \
  "${INPUT_ARGS[@]}" \
  -vf "scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},fps=${FPS}" \
  -q:v 7 -update 1 -y "${TMP_DIR}/frame.jpg" &
FF_PID=$!
trap 'kill "$FF_PID" 2>/dev/null || true; cleanup' EXIT

while kill -0 "$FF_PID" 2>/dev/null; do
  if [[ -s "${TMP_DIR}/frame.jpg" ]]; then
    curl -sS -X POST "${AUTH_ARGS[@]}" \
      -H "Content-Type: image/jpeg" \
      --data-binary "@${TMP_DIR}/frame.jpg" \
      "${BRIDGE_URL}/api/v1/proxy/${SLOT_ID}" >/dev/null || true
  fi
  sleep "$SLEEP_SEC"
done
