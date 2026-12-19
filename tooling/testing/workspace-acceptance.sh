#!/usr/bin/env bash
# Run from the repository root on an isolated Linux build host with a local replica set.
set -euo pipefail
# --outage owns every process it suspends, including the replica set.
outage_mongo=''
if [[ "${1:-}" == --outage ]]; then
    outage_mongo=$(docker run --rm -d -p 127.0.0.1:29478:27017 mongo:7.0.50 --replSet vizzyDrill --bind_ip_all)
    [[ "$outage_mongo" =~ ^[0-9a-f]{64}$ ]]
    remove_drill_db(){
        docker unpause "$outage_mongo" >/dev/null 2>&1 || true
        docker stop --time 5 "$outage_mongo" >/dev/null
    }
    trap remove_drill_db EXIT
    for attempt in {1..30}; do
        if docker exec "$outage_mongo" mongosh --quiet --eval 'db.adminCommand({ping:1})' >/dev/null 2>&1; then break; fi
        sleep 1
    done
    docker exec "$outage_mongo" mongosh --quiet --eval 'rs.initiate({_id:"vizzyDrill",members:[{_id:0,host:"localhost:27017"}]}); for(let i=0;i<100 && !db.hello().isWritablePrimary;i++)sleep(200); if(!db.hello().isWritablePrimary)quit(1)'
    export VIZZY_TEST_MONGO='mongodb://127.0.0.1:29478/?directConnection=true'
    set -- --restore
fi
: "${VIZZY_TEST_MONGO:?set the loopback test replica set URI}"
export TEST_WORKSPACE_RUNNER=1 BOOT_NETWORK_CHECK_ENABLED=false
export HOST=127.0.0.1 VIZZY_CLUSTER_BIND=127.0.0.1 VIZZY_CLUSTER_HOST=127.0.0.1
export TEST_BASE_URL=http://localhost:29486 TEST_SECOND_GATEWAY=http://localhost:29487
export VITE_BASE_URL="$TEST_BASE_URL" ALLOWED_HOSTS="$TEST_BASE_URL" TRUSTED_ORIGINS="$TEST_BASE_URL"
export SERVER_AUTH_SECRET="$(openssl rand -hex 32)" SERVER_CONFIG_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export NODE_ENV=test
new_database(){ bun --no-env-file -e '
const u=new URL(process.env.VIZZY_TEST_MONGO);
if(u.protocol!=="mongodb:"||!["localhost","127.0.0.1"].includes(u.hostname))throw Error("Use local replica set");
u.pathname="/vizzy_ui_disposable_"+crypto.randomUUID().replaceAll("-","");
console.log(u.href)'
}
SERVER_DATABASE_URL=$(new_database)
initial=$SERVER_DATABASE_URL
weed_pid=''
export SERVER_DATABASE_URL
tmp=$(mktemp -d)
pids=()
proxies=()
monitor=''
stop_servers(){
    if [[ -n "$monitor" ]]; then
        kill "$monitor" 2>/dev/null || true
        for pid in "${pids[@]}"; do kill -CONT "$pid" 2>/dev/null || true; done
    fi
    for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
    # Nitro may close its listener while background timers keep Bun alive.
    local started=$SECONDS deadline=$((SECONDS+10)) failed=0
    for pid in "${pids[@]}"; do
        while kill -0 "$pid" 2>/dev/null && ((SECONDS < deadline)); do sleep 0.2; done
        if kill -0 "$pid" 2>/dev/null; then
            echo "Test gateway $pid still alive after drain, forcing exit" >&2
            failed=1
            kill -KILL "$pid" 2>/dev/null || true
        fi
    done
    for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
    if ((${#pids[@]} > 0 && !failed)); then echo "Gateways exited cleanly in $((SECONDS-started))s"; fi
    pids=()
    return "$failed"
}
cleanup(){
    for proxy in "${proxies[@]}"; do kill "$proxy" 2>/dev/null || true; wait "$proxy" || true; done
    local failed=0
    if [[ -n "$outage_mongo" ]]; then
        docker unpause "$outage_mongo" >/dev/null 2>&1 || true
        if [[ -n "$weed_pid" ]]; then kill -CONT "$weed_pid" 2>/dev/null || true; fi
    fi
    stop_servers || failed=1
    if [[ -n "$weed_pid" ]]; then kill "$weed_pid" 2>/dev/null || true; wait "$weed_pid" || true; fi
    if [[ -n "$outage_mongo" ]]; then
        remove_drill_db || failed=1
    else
    for uri in "$initial" "$SERVER_DATABASE_URL"; do
    SERVER_DATABASE_URL="$uri" bun --no-env-file -e '
    import {MongoClient} from "mongodb";
    const c=await MongoClient.connect(process.env.SERVER_DATABASE_URL);
    try {if(/^vizzy_ui_disposable_[a-f0-9]{32}$/.test(c.db().databaseName))await c.db().dropDatabase()}finally{await c.close()}'
    if [[ "$initial" == "$SERVER_DATABASE_URL" ]]; then break; fi
    done
    fi
    rm -rf -- "$tmp"
    if ((failed)); then exit 1; fi
}
trap cleanup EXIT
export APP_DATA_DIR="$tmp/files"
mkdir "$APP_DATA_DIR"
run(){ bun --no-env-file --conditions=production "apps/web/tools/$1.ts" "${@:2}"; }
specs=(workspace-roles workspace-release editor-convergence mixed-slides workspace-debug workspace-push workspace-live workspace-views workspace-continuous)
if [[ "${1:-}" == --application ]]; then
    : "${VIZZY_PORT_PATH:?set a local application checkout}"
    : "${VIZZY_PORT_COMMAND:?set a JSON command}"
    : "${VIZZY_PORT_EXPECT:?set the expected public state subset}"
    specs=(workspace-application)
elif [[ "${1:-}" == --balanced ]]; then
    command -v haproxy >/dev/null
    specs=(editor-convergence)
    export TEST_BASE_URL=http://localhost:29488 TEST_SECOND_GATEWAY=http://localhost:29489
    export VITE_BASE_URL="$TEST_BASE_URL" ALLOWED_HOSTS="$TEST_BASE_URL,$TEST_SECOND_GATEWAY" TRUSTED_ORIGINS="$TEST_BASE_URL,$TEST_SECOND_GATEWAY"
    TEST_WORKER_PARTITION=1 run workspace-services
elif [[ "${1:-}" == --handover ]]; then
    specs=(editor-convergence)
    # Pace the tiny fixture so shutdown deterministically overlaps a real transcode.
    export VIZZY_DRILL_FFMPEG
    VIZZY_DRILL_FFMPEG=$(command -v "${FFMPEG_PATH:-ffmpeg}")
    printf '%s\n' '#!/bin/sh' 'exec "$VIZZY_DRILL_FFMPEG" -re "$@"' > "$tmp/ffmpeg-paced"
    chmod +x "$tmp/ffmpeg-paced"
    # The pacing wrapper has no sibling ffprobe. Keep using the installed probe.
    FFPROBE_PATH="${FFPROBE_PATH:-$(command -v ffprobe)}" FFMPEG_PATH="$tmp/ffmpeg-paced" run media-drain
    run worker-takeover
    run workspace-services
elif [[ "${1:-}" == --restore ]]; then
    specs=(workspace-release)
    export VIZZY_S3_BUCKET=vizzy-source VIZZY_S3_ENDPOINT=http://127.0.0.1:29482 VIZZY_S3_REGION=us-east-1
    export VIZZY_S3_ACCESS_KEY="$(openssl rand -hex 12)" VIZZY_S3_SECRET_KEY="$(openssl rand -hex 24)"
    mkdir "$tmp/weed"
    AWS_ACCESS_KEY_ID="$VIZZY_S3_ACCESS_KEY" AWS_SECRET_ACCESS_KEY="$VIZZY_S3_SECRET_KEY" \
        weed mini -dir="$tmp/weed" -ip=127.0.0.1 -ip.bind=127.0.0.1 -s3.port=29482 \
        -master.port=29483 -volume.port=29484 -filer.port=29485 -admin.ui=false \
        -bucket=vizzy-source,vizzy-target >"$tmp/weed.log" 2>&1 &
    weed_pid=$!
    curl -sS --retry 30 --retry-connrefused --retry-delay 1 "$VIZZY_S3_ENDPOINT" >/dev/null || { tail "$tmp/weed.log"; exit 1; }
    kill -0 "$weed_pid"
    run shared-uploads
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
    run playback-drift
    run animated-media
    run preview-still
fi
(cd apps/web && NODE_ENV=production NITRO_PRESET=bun bun run build)
CHROMIUM_PATH=$(bun --no-env-file -e 'import {chromium} from "playwright";console.log(chromium.executablePath())')
export CHROMIUM_PATH
test -x "$CHROMIUM_PATH"
if [[ -z "${1:-}" ]]; then run workspace-http; fi
bun --no-env-file tooling/testing/seed.mjs
# Force the replay service and its wall backend onto separate workers.
if [[ -z "${1:-}" ]]; then
    export TEST_PREVIEW_SPILL=1
    bun --no-env-file --conditions=production - <<'JS'
import {db} from '@repo/db'
import {setConfigValue} from '@repo/db/config'
await setConfigValue({key:'execution.preview',updatedBy:'workspace-acceptance',value:1})
await db.client.close()
JS
fi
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
start_servers(){
for port in 29486 29487; do
    # srvx skips listener shutdown when CI is set. Run only the gateway with production signal handling.
    env -u CI NODE_ENV=production VIZZY_NODE_ID="test-$port" PORT="$port" bun --no-env-file apps/web/.output/server/index.mjs &
    pids+=("$!")
    curl -fsS --retry 20 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$port/" >/dev/null
    kill -0 "$!"
done
}
if [[ -z "${1:-}" || "${1:-}" == --handover ]]; then
    # A readiness-only gateway must drain even if the bus route never loaded.
    env -u CI NODE_ENV=production VIZZY_NODE_ID=test-29486 PORT=29486 bun --no-env-file apps/web/.output/server/index.mjs &
    pids=("$!")
    curl -fsS --retry 25 --retry-all-errors --retry-delay 1 http://127.0.0.1:29486/api/ready >/dev/null
    stop_servers
    pids=()
    echo "PASS readiness-only gateway stopped cleanly"
fi
start_servers
if [[ "${1:-}" == --balanced ]]; then
    for front in 29488 29489; do
        cat >"$tmp/$front.cfg" <<EOF
defaults
    mode http
    timeout connect 3s
    timeout client 60s
    timeout server 60s
    timeout tunnel 120s
listen vizzy
    bind 127.0.0.1:$front
    balance roundrobin
    option httpchk
    http-check send meth GET uri /api/ready ver HTTP/1.1 hdr Host localhost:$front
    http-check expect status 200
    http-response set-header X-Test-Node %[srv_name]
    default-server inter 200ms fall 2 rise 2 init-state fully-down
    server a 127.0.0.1:29486 check
    server b 127.0.0.1:29487 check
EOF
        haproxy -db -f "$tmp/$front.cfg" &
        proxies+=("$!")
    done
fi
if [[ "${1:-}" == --handover || "${1:-}" == --balanced ]]; then
    export VIZZY_TEST_DRAIN_REQUEST="$tmp/drain"
    for port in 29486 29487; do
        curl -fsS --retry 25 --retry-all-errors --retry-delay 1 "http://localhost:$port/api/ready" >/dev/null
    done
    if [[ "$1" == --balanced ]]; then
        for proxy in "${proxies[@]}"; do kill -0 "$proxy"; done
        sleep 1
    fi
    (
        while [[ ! -s "$VIZZY_TEST_DRAIN_REQUEST" ]]; do sleep 0.05; done
        kill -USR2 "${pids[0]}"
        for attempt in {1..40}; do
            if curl -sS http://localhost:29486/api/ready | grep -q '"draining"'; then
                curl -fsS http://localhost:29487/api/ready >/dev/null
                if [[ "$1" == --balanced ]]; then
                    for front in 29488 29489; do
                        hits=0
                        for attempt in {1..60}; do
                            if curl -fsS -D - -o /dev/null "http://localhost:$front/api/ready" | grep -qi '^x-test-node: b'; then
                                hits=$((hits+1))
                            else hits=0; fi
                            if ((hits>=4)); then break; fi
                            sleep 0.1
                        done
                        ((hits>=4)) || exit 1
                    done
                fi
                kill -TERM "${pids[0]}"
                exit 0
            fi
            sleep 0.05
        done
        exit 1
    ) &
    monitor=$!
    if [[ "$1" == --balanced ]]; then run balanced; else run playback-drift --handover; fi
    wait "$monitor"
    monitor=''
    for attempt in {1..50}; do
        if ! kill -0 "${pids[0]}" 2>/dev/null; then break; fi
        sleep 0.2
    done
    if kill -0 "${pids[0]}" 2>/dev/null; then echo 'Gateway failed to retire' >&2; exit 1; fi
    wait "${pids[0]}"
    pids=("${pids[1]}")
    env -u CI NODE_ENV=production VIZZY_NODE_ID=test-29486 PORT=29486 bun --no-env-file apps/web/.output/server/index.mjs &
    pids+=("$!")
    curl -fsS --retry 25 --retry-all-errors --retry-delay 1 http://localhost:29486/api/ready >/dev/null
    if [[ "$1" == --balanced ]]; then sleep 1; run balanced --rejoined; fi
    echo 'PASS retired gateway rejoined before collaborative editing'
fi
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
if [[ "${1:-}" == --balanced && "${VIZZY_TEST_CONCURRENT:-}" == 1 ]]; then
    # Separate seeded projects for live binding, service failover and Git conflicts.
    bun run test:e2e --project=chromium --retries=0 --reporter=list --workers=3 \
        workspace-live.spec.ts workspace-continuous.spec.ts workspace-push.spec.ts | tee "$tmp/concurrent"
    grep -Eq '[1-9][0-9]* passed' "$tmp/concurrent"
    if grep -Eq '[1-9][0-9]* skipped' "$tmp/concurrent"; then exit 1; fi
fi
for spec in "${specs[@]}"; do
    bun run test:e2e --project=chromium --retries=0 --reporter=list "$spec.spec.ts" | tee "$tmp/report"
    grep -Eq '[1-9][0-9]* passed' "$tmp/report"
    if grep -Eq '[1-9][0-9]* skipped' "$tmp/report"; then exit 1; fi
done
if [[ -n "$monitor" ]]; then test -f "$tmp/resumed"; fi
if [[ "${1:-}" == --restore ]]; then
    # The second authenticated request is inside the throttle window.
    # Require its trailing update to reach Mongo before taking the backup.
    export last_seen_since
    last_seen_since=$(node --input-type=module - <<'JS'
import {request} from 'playwright'
const http=await request.newContext({baseURL:process.env.TEST_BASE_URL,storageState:'apps/web/tests/.auth/user_admin.json'})
try {
    for(let i=0;i<2;i++){
        if(i)console.log(Date.now())
        const response=await http.get('/quarry')
        if(!response.ok()||new URL(response.url()).pathname!=='/quarry')throw Error('Admin request failed')
    }
}finally{await http.dispose()}
JS
)
    if [[ -n "$outage_mongo" ]]; then
        docker pause "$outage_mongo" >/dev/null
        kill -STOP "$weed_pid"
        (
            sleep 2
            kill -CONT "$weed_pid"
            docker unpause "$outage_mongo" >/dev/null
        ) &
        resume=$!
        stop_servers
        wait "$resume"
        echo 'PASS gateway drain across a temporary MongoDB and SeaweedFS outage'
    else
        stop_servers
    fi
    # Simulate one missed interval while the installation is offline.
    export TEST_RESTORED_STATE
    TEST_RESTORED_STATE=$(bun --no-env-file - <<'JS'
import {MongoClient,ObjectId} from 'mongodb'
const client=await MongoClient.connect(process.env.SERVER_DATABASE_URL)
const db=client.db()
const admin=await db.collection('user').findOne({email:'admin@test.local'})
if(!(Number(admin?.lastSeen)>=Number(process.env.last_seen_since)))throw Error('Shutdown lost the final presence update')
const {fixtures}=await Bun.file('apps/web/tests/.fixtures/seed-manifest.json').json()
const project=await db.collection('projects').findOne({_id:new ObjectId(fixtures.workspaceRelease.project)})
await db.collection('projects').updateOne({_id:project._id},{$set:{visibility:'public'}})
const stage=project.stages.find(s=>s.id===project.defaultStageId)
const release=stage.publishedCommitId.toString()
const row=await db.collection('workspaceRuns').findOneAndUpdate({_id:release+':task:Bound'},{$set:{due:new Date(0)}})
if (!row?.state) throw Error('Missing scheduled task checkpoint')
await db.collection('walls').updateOne({wallId:fixtures.galleryWallId},{$set:{layoutTemplate:stage.layout}})
console.log(JSON.stringify({release,count:Number(row.state)}))
await client.close()
JS
)
    digest=$(VIZZY_WRITERS_STOPPED=yes run storage-archive backup "$tmp/archive" | awk '/^backup / {print $2}')
    [[ "$digest" =~ ^[a-f0-9]{64}$ ]]
    SERVER_DATABASE_URL=$(new_database)
    export VIZZY_S3_BUCKET=vizzy-target APP_DATA_DIR="$tmp/recovered"
    mkdir "$APP_DATA_DIR"
    VIZZY_WRITERS_STOPPED=yes run storage-archive restore "$tmp/archive" "$digest"
    start_servers
    bun run test:e2e --project=chromium --retries=0 --reporter=list workspace-restored.spec.ts | tee "$tmp/recovered-report"
    grep -Eq '1 passed' "$tmp/recovered-report"
fi
