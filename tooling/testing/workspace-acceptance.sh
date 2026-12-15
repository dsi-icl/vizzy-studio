#!/usr/bin/env bash
# Run from the repository root on an isolated Linux build host with a local replica set.
set -euo pipefail
: "${VIZZY_TEST_MONGO:?set the loopback test replica set URI}"
export TEST_WORKSPACE_RUNNER=1 BOOT_NETWORK_CHECK_ENABLED=false
export HOST=127.0.0.1 VIZZY_CLUSTER_BIND=127.0.0.1 VIZZY_CLUSTER_HOST=127.0.0.1
export TEST_BASE_URL=http://localhost:29486 TEST_SECOND_GATEWAY=http://localhost:29487
export VITE_BASE_URL="$TEST_BASE_URL" ALLOWED_HOSTS="$TEST_BASE_URL" TRUSTED_ORIGINS="$TEST_BASE_URL"
export SERVER_AUTH_SECRET="$(openssl rand -hex 32)" SERVER_CONFIG_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export NODE_ENV=test
SERVER_DATABASE_URL=$(bun --no-env-file -e '
const u=new URL(process.env.VIZZY_TEST_MONGO);
if(u.protocol!=="mongodb:"||!["localhost","127.0.0.1"].includes(u.hostname))throw Error("Use local replica set");
u.pathname="/vizzy_ui_disposable_"+crypto.randomUUID().replaceAll("-","");
console.log(u.href)')
export SERVER_DATABASE_URL
tmp=$(mktemp -d)
pids=()
cleanup(){
    for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
    bun --no-env-file -e '
    import {MongoClient} from "mongodb";
    const c=await MongoClient.connect(process.env.SERVER_DATABASE_URL);
    try {if(/^vizzy_ui_disposable_[a-f0-9]{32}$/.test(c.db().databaseName))await c.db().dropDatabase()}finally{await c.close()}'
    rm -rf -- "$tmp"
}
trap cleanup EXIT
export APP_DATA_DIR="$tmp/files"
mkdir "$APP_DATA_DIR"
run(){ bun --no-env-file --conditions=production "apps/web/tools/$1.ts" "${@:2}"; }
run media-readiness
run test-retirement
run workspace-publication
run test-workspace-inputs
run workspace-smoke
run workspace-continuity --crash
run workspace-services
run sdk-playground
run timing-lab
run animated-media
run preview-still
(cd apps/web && NODE_ENV=production NITRO_PRESET=bun bun run build)
CHROMIUM_PATH=$(bun --no-env-file -e 'import {chromium} from "playwright";console.log(chromium.executablePath())')
export CHROMIUM_PATH
test -x "$CHROMIUM_PATH"
run workspace-http
bun --no-env-file tooling/testing/seed.mjs
for port in 29486 29487; do
    NODE_ENV=production VIZZY_NODE_ID="test-$port" PORT="$port" bun --no-env-file apps/web/.output/server/index.mjs &
    pids+=("$!")
    curl -fsS --retry 20 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$port/" >/dev/null
    kill -0 "$!"
done
# The release test pushes through the second gateway and uses Studio through the first.
for spec in workspace-release editor-convergence mixed-slides workspace-debug; do
    bun run test:e2e --project=chromium --retries=0 --reporter=list "$spec.spec.ts" | tee "$tmp/report"
    grep -Eq '[1-9][0-9]* passed' "$tmp/report"
    if grep -Eq '[1-9][0-9]* skipped' "$tmp/report"; then exit 1; fi
done
