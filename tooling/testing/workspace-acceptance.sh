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
monitor=''
cleanup(){
    if [[ -n "$monitor" ]]; then
        kill "$monitor" 2>/dev/null || true
        for pid in "${pids[@]}"; do kill -CONT "$pid" 2>/dev/null || true; done
    fi
    for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
    # Let gateways finish draining before dropping their database.
    for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null || true; done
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
specs=(workspace-release editor-convergence mixed-slides workspace-debug)
if [[ "${1:-}" == --application ]]; then
    : "${VIZZY_PORT_PATH:?set a local application checkout}"
    : "${VIZZY_PORT_COMMAND:?set a JSON command}"
    : "${VIZZY_PORT_EXPECT:?set the expected public state subset}"
    specs=(workspace-application)
else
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
fi
(cd apps/web && NODE_ENV=production NITRO_PRESET=bun bun run build)
CHROMIUM_PATH=$(bun --no-env-file -e 'import {chromium} from "playwright";console.log(chromium.executablePath())')
export CHROMIUM_PATH
test -x "$CHROMIUM_PATH"
if [[ "${1:-}" != --application ]]; then run workspace-http; fi
bun --no-env-file tooling/testing/seed.mjs
if [[ "${1:-}" == --application && -n "${VIZZY_PORT_CATALOG:-}" ]]; then
    bun --no-env-file --conditions=production - <<'JS'
import {db} from '@repo/db'
import {setConfigValue} from '@repo/db/config'
import {inputCatalog} from './apps/web/src/lib/workspaceInputs'
const value=inputCatalog.parse(JSON.parse(process.env.VIZZY_PORT_CATALOG))
await setConfigValue({key:'workspace-inputs.catalog',updatedBy:'application-rehearsal',value})
await db.client.close()
JS
fi
for port in 29486 29487; do
    NODE_ENV=production VIZZY_NODE_ID="test-$port" PORT="$port" bun --no-env-file apps/web/.output/server/index.mjs &
    pids+=("$!")
    curl -fsS --retry 20 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$port/" >/dev/null
    kill -0 "$!"
done
# The release test pushes through the second gateway and uses Studio through the first.
if [[ "${1:-}" == --application && -n "${VIZZY_PORT_SERVICE:-}" ]]; then
    export VIZZY_TEST_SUSPEND_REQUEST="$tmp/suspend"
    (
        while [[ ! -s "$VIZZY_TEST_SUSPEND_REQUEST" ]]; do sleep 0.05; done
        case "$(cat "$VIZZY_TEST_SUSPEND_REQUEST")" in
            test-29486) owner=${pids[0]} ;;
            test-29487) owner=${pids[1]} ;;
            *) exit 1 ;;
        esac
        kill -STOP "$owner"
        sleep 4
        kill -CONT "$owner"
        touch "$tmp/resumed"
    ) &
    monitor=$!
fi
for spec in "${specs[@]}"; do
    bun run test:e2e --project=chromium --retries=0 --reporter=list "$spec.spec.ts" | tee "$tmp/report"
    grep -Eq '[1-9][0-9]* passed' "$tmp/report"
    if grep -Eq '[1-9][0-9]* skipped' "$tmp/report"; then exit 1; fi
done
if [[ -n "$monitor" ]]; then test -f "$tmp/resumed"; fi
