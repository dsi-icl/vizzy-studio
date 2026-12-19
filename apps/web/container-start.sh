#!/usr/bin/env sh
set -eu

log() {
  printf '[boot-deps] %s\n' "$*"
}

normalize_wrapped_env() {
  key="$1"
  raw="$(printenv "$key" 2>/dev/null || true)"
  if [ -z "$raw" ]; then
    return 0
  fi

  cleaned="$(printf '%s' "$raw" | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
  if [ "$cleaned" != "$raw" ]; then
    export "$key=$cleaned"
    log "Normalized quoted env: $key"
  fi
}

normalize_runtime_env() {
  normalize_wrapped_env SERVER_DATABASE_URL
  normalize_wrapped_env SERVER_AUTH_SECRET
  normalize_wrapped_env SERVER_CONFIG_ENCRYPTION_KEY
  normalize_wrapped_env VITE_BASE_URL
  normalize_wrapped_env ALLOWED_HOSTS
  normalize_wrapped_env TRUSTED_ORIGINS
}

as_app() {
  if [ "$(id -u)" = "0" ]; then
    gosu app "$@"
    return
  fi
  "$@"
}

run_as_app() {
  if [ "$(id -u)" = "0" ]; then
    exec gosu app "$@"
  fi
  exec "$@"
}

start_as_app_background() {
  if [ "$(id -u)" = "0" ]; then
    gosu app "$@" &
    return
  fi
  "$@" &
}

normalize_runtime_env

APP_PID=""
FFMPEG_INSTALL_PID=""

shutdown() {
  signal="$1"
  log "Received ${signal}; forwarding to child processes"

  if [ -n "$APP_PID" ] && kill -0 "$APP_PID" 2>/dev/null; then
    kill -TERM "$APP_PID" 2>/dev/null || true
  fi
  if [ -n "$FFMPEG_INSTALL_PID" ] && kill -0 "$FFMPEG_INSTALL_PID" 2>/dev/null; then
    kill -TERM "$FFMPEG_INSTALL_PID" 2>/dev/null || true
  fi
}

trap 'shutdown TERM' TERM
trap 'shutdown INT' INT
trap 'shutdown QUIT' QUIT
# tini -g also delivers the drain request directly to Bun. Keep the parent alive.
trap ':' USR2

# The browser is bundled outside writable runtime data.
DEPS_ROOT="${APP_DATA_DIR:-/app/data}"
PW_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/vizzy-playwright}"
UPLOAD_PATH="${UPLOAD_DIR:-$DEPS_ROOT/uploads}"
TMP_PATH="${TMP_DIR:-$DEPS_ROOT/tmp}"
ASSET_PATH="${ASSET_DIR:-$DEPS_ROOT/assets}"
# Only manage the writable cache. A packaged FFmpeg may live under /usr/bin.
BIN_PATH="$DEPS_ROOT/bin"
CACHE_PATH="$DEPS_ROOT/cache"
FFMPEG_CACHE_PATH="$CACHE_PATH/ffmpeg"

# Create writable runtime folders on every boot.
mkdir -p \
  "$DEPS_ROOT" \
  "$UPLOAD_PATH" \
  "$TMP_PATH" \
  "$ASSET_PATH" \
  "$BIN_PATH" \
  "$CACHE_PATH" \
  "$FFMPEG_CACHE_PATH"

if [ "$(id -u)" = "0" ]; then
  chown -R app:app \
    "$DEPS_ROOT" \
    "$UPLOAD_PATH" \
    "$TMP_PATH" \
    "$ASSET_PATH" \
    "$BIN_PATH" \
    "$CACHE_PATH" \
    "$FFMPEG_CACHE_PATH" >/dev/null 2>&1 || true
fi

log "Dependency root: $DEPS_ROOT"
log "Playwright cache path: $PW_PATH"

# Chromium is installed in the image alongside its matching Playwright version.

# Install static ffmpeg silently in the background if missing.
FFMPEG_BIN="${FFMPEG_PATH:-$DEPS_ROOT/bin/ffmpeg}"
if [ ! -x "$FFMPEG_BIN" ]; then
  (
    log "FFmpeg install started"
    URL="${FFMPEG_STATIC_URL:-}"
    SHA="${FFMPEG_STATIC_SHA256:-}"
    if [ -z "$URL" ]; then
      log "FFmpeg install skipped: FFMPEG_STATIC_URL is empty"
      exit 0
    fi

    CACHE_DIR="$FFMPEG_CACHE_PATH"
    TMP_DIR="$(mktemp -d /tmp/ffmpeg.XXXXXX)"
    ARCHIVE="$TMP_DIR/ffmpeg.tar.xz"
    mkdir -p "$CACHE_DIR" "$(dirname "$FFMPEG_BIN")" >/dev/null 2>&1 || true

    if [ -f "$CACHE_DIR/archive.tar.xz" ] && [ -n "$SHA" ]; then
      if echo "$SHA  $CACHE_DIR/archive.tar.xz" | sha256sum -c - >/dev/null 2>&1; then
        log "FFmpeg cache hit (checksum valid)"
        cp "$CACHE_DIR/archive.tar.xz" "$ARCHIVE"
      else
        log "FFmpeg cache present but checksum invalid; redownloading"
      fi
    fi

    if [ ! -f "$ARCHIVE" ]; then
      log "Downloading FFmpeg archive"
      if ! curl -fsSL "$URL" -o "$ARCHIVE"; then
        log "FFmpeg download failed"
        exit 0
      fi
      if [ -z "$SHA" ]; then
        log "CRITICAL: FFMPEG_STATIC_SHA256 is required; refusing to install unverified binary"
        exit 1
      fi
      if ! echo "$SHA  $ARCHIVE" | sha256sum -c - >/dev/null 2>&1; then
        log "CRITICAL: FFmpeg checksum verification failed"
        exit 1
      fi
      cp "$ARCHIVE" "$CACHE_DIR/archive.tar.xz" >/dev/null 2>&1 || true
    fi

    if ! tar -xJf "$ARCHIVE" -C "$TMP_DIR" >/dev/null 2>&1; then
      log "FFmpeg archive extraction failed"
      exit 0
    fi
    FOUND="$(find "$TMP_DIR" -type f -name ffmpeg | head -n 1)"
    if [ -n "$FOUND" ]; then
      if cp "$FOUND" "$FFMPEG_BIN.tmp" && chmod 0755 "$FFMPEG_BIN.tmp" && mv "$FFMPEG_BIN.tmp" "$FFMPEG_BIN"; then
        log "FFmpeg install completed at $FFMPEG_BIN"
      else
        log "FFmpeg install failed while copying binary to $FFMPEG_BIN"
      fi
    else
      log "FFmpeg binary not found in extracted archive"
    fi
    rm -rf "$TMP_DIR"
  ) &
  FFMPEG_INSTALL_PID="$!"
else
  log "FFmpeg already present at $FFMPEG_BIN"
fi

log "Starting app server"
start_as_app_background bun --dns-result-order="${DNS_RESULT_ORDER:-ipv4first}" .output/server/index.mjs
APP_PID="$!"

set +e
while :; do
  wait "$APP_PID"
  APP_EXIT_CODE="$?"
  # A trapped signal interrupts wait before the server has finished draining.
  if ! kill -0 "$APP_PID" 2>/dev/null; then break; fi
done
set -e

if [ -n "$FFMPEG_INSTALL_PID" ] && kill -0 "$FFMPEG_INSTALL_PID" 2>/dev/null; then
  wait "$FFMPEG_INSTALL_PID" 2>/dev/null || true
fi

exit "$APP_EXIT_CODE"
