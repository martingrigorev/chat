#!/bin/sh
set -e

DATA_DIR="${DATA_DIR:-/data}"
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

# Ensure structured storage tree exists on mounted Synology volume
mkdir -p \
  "$DATA_DIR/db" \
  "$DATA_DIR/uploads/images" \
  "$DATA_DIR/uploads/voice" \
  "$DATA_DIR/uploads/video" \
  "$DATA_DIR/uploads/files" \
  "$DATA_DIR/uploads/avatars" \
  "$DATA_DIR/cache/thumbnails" \
  "$DATA_DIR/cache/temp" \
  "$DATA_DIR/cache/downloads"

if [ "$(id -u)" = "0" ]; then
  # Adjust Synology bind-mount permissions only if mismatched
  chown -R "$PUID:$PGID" "$DATA_DIR" 2>/dev/null || true
  exec su-exec "$PUID:$PGID" "$@"
fi

exec "$@"
