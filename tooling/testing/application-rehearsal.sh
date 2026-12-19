#!/usr/bin/env bash
# Runs workspace-acceptance.sh --application against the committed fixture application, with a
# loopback TLS feed, so the rehearsal never contacts an external provider.
set -euo pipefail
work=$(mktemp -d)
feed=''
cleanup(){
    if [[ -n "$feed" ]]; then kill "$feed" 2>/dev/null || true; wait "$feed" 2>/dev/null || true; fi
    rm -rf -- "$work"
}
trap cleanup EXIT
# The test fetches HEAD of a Git checkout, so give the fixture its own repository.
mkdir "$work/app"
cp -R tooling/testing/application/project tooling/testing/application/server "$work/app"
git -C "$work/app" init -q -b main
git -C "$work/app" add -A
git -C "$work/app" -c user.name=Fixture -c user.email=fixture@example.test \
    commit -q --no-gpg-sign -m 'test: Fixture application'
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
    -addext subjectAltName=IP:127.0.0.1 -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
FEED_CERT="$work/cert.pem" FEED_KEY="$work/key.pem" \
    bun --no-env-file tooling/testing/application-feed.ts >"$work/feed.port" &
feed=$!
for _ in {1..100}; do [[ -s "$work/feed.port" ]] && break; sleep 0.1; done
port=$(head -1 "$work/feed.port")
[[ "$port" =~ ^[0-9]+$ ]]
# The gateways trust the feed's one-day certificate and nothing else changes.
export NODE_EXTRA_CA_CERTS="$work/cert.pem"
export VIZZY_PORT_PATH="$work/app"
export VIZZY_PORT_COMMAND='{"mode":"retried"}' VIZZY_PORT_EXPECT='{"mode":"retried"}'
export VIZZY_PORT_BUTTON=Reset VIZZY_PORT_SERVICE=Ticker VIZZY_PORT_COUNTER=count
export VIZZY_PORT_PREVIEW_COUNTER=count VIZZY_PORT_GRID=2,1,0,0,1,0 VIZZY_PORT_INPUTS=ticker
export VIZZY_PORT_CATALOG='[{"name":"ticker","url":"wss://127.0.0.1:'"$port"'/"}]'
bash tooling/testing/workspace-acceptance.sh --application
