#!/usr/bin/env bash
# ScenaFlow NDI Proxy Thumbnail Sender (320x180 @ 5fps JPEG)
# Usage:
#   ./bridge/proxy-sender.sh "CAM-1" 1 "http://127.0.0.1:8080"
#
# Optional env var when BRIDGE_API_TOKEN is enabled on bridge/server.ts:
#   BRIDGE_API_TOKEN="your-token" ./bridge/proxy-sender.sh "CAM-1" 1

set -euo pipefail

NDI_NAME="${1:?Usage: $0 <NDI_SOURCE_NAME> <SLOT_ID> [BRIDGE_URL]}"
SLOT_ID="${2:?Usage: $0 <NDI_SOURCE_NAME> <SLOT_ID> [BRIDGE_URL]}"
BRIDGE_URL="${3:-http://127.0.0.1:8080}"
FPS="${PROXY_FPS:-5}"

TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

AUTH_ARGS=()
if [[ -n "${BRIDGE_API_TOKEN:-}" ]]; then
  AUTH_ARGS=(-H "Authorization: Bearer ${BRIDGE_API_TOKEN}")
fi

echo "[proxy] Streaming '${NDI_NAME}' -> ${BRIDGE_URL}/api/v1/proxy/${SLOT_ID} (${FPS} fps, 320x180)"

ffmpeg -hide_banner -loglevel error \
  -f libndi_newtek -i "$NDI_NAME" \
  -vf "scale=320:180:force_original_aspect_ratio=increase,crop=320:180,fps=${FPS}" \
  -q:v 8 -update 1 -y "${TMP_DIR}/frame.jpg" &
FF_PID=$!
trap 'kill "$FF_PID" 2>/dev/null || true; cleanup' EXIT

while kill -0 "$FF_PID" 2>/dev/null; do
  if [[ -s "${TMP_DIR}/frame.jpg" ]]; then
    curl -sS -X POST "${AUTH_ARGS[@]}" \
      -H "Content-Type: image/jpeg" \
      --data-binary "@${TMP_DIR}/frame.jpg" \
      "${BRIDGE_URL}/api/v1/proxy/${SLOT_ID}" >/dev/null || true
  fi
  sleep "0.2"
done
