# Staging wall load tests

The harness generates simultaneous HTTP requests for a known deep-zoom image through one or more staging load balancers. It times each logical screen from the start of a round until its last tile body arrives. It can also collect gateway counters. It creates no projects, launches no presentations, sends no commands and never stops services.

Use it to answer three questions.

- How long does the slowest screen wait for image bytes?
- How much demand reaches each gateway, its peers and storage?
- Does the surviving deployment continue serving complete rounds during a controlled restart?

## Run a scenario

1. Use a dedicated, published staging fixture accessible without credentials. Check that its root tile and selected rectangle exist. Copy the asset ID, source and zoom from a working `/api/image-tiles/<asset>/<source>/<zoom>/<x>/<y>` URL. Requests follow no redirects. The tool checks status, media type and WebP header.
2. Copy [the example](../apps/web/tools/wall-load.example.json) to a local file called `stage.json`. Replace the reserved example origins and asset details. Use HTTPS origins without paths or trailing slashes. Loopback HTTP is supported. The tool cannot determine whether an origin is production. Confirm the destinations before using `--run`.
3. Start each staging gateway and verify discovery in Admin → Stats → Cluster. For optional automatic metrics, supply `VIZZY_LOAD_MONGO` through the environment with a database name and read-only find permission on that database's `vizzyClusterMembers` collection. Do not use application write credentials. Without it, use the dashboard alongside the client report.
4. From the repository root, review the expanded plan, then run from a separate host on the screen network. Save the plan and report together. Round summaries go to stderr.

```sh
bun apps/web/tools/wall-load.ts stage.json
bun apps/web/tools/wall-load.ts stage.json --run > report.json
```

The example assumes an 8 × 8 layout and two controllers. Each screen requests four columns by three rows starting at the wall's tile offset `x`, `y` (default 0, 0). This requires a 32 × 24 region at the selected zoom. Each controller requests the overview at 0/0/0. That makes 770 requests per round. Use zero controllers to reproduce the 768-request benchmark or set `across` and `down` to 3 for nine tiles per screen. Add a named object to `walls` for each additional wall. All start in the same round. Screens and then controllers alternate between origins with all of one client's tiles going to the same origin. A load balancer still chooses the backend. Check membership counters for actual distribution.

The tool allows up to 2,048 requests per round and 128 rounds. It uses one Bun process and its connection pool. Logical requests can queue locally. Watch the generator's CPU and network. A 96 MB round every second can occupy much of a gigabit link. Run a small scenario first.

## Interpreting results

- `tileMs`, `screenMs` and `controllerMs` give p50, p95 and maximum completion times in milliseconds for successful transfers or complete clients. `ms` includes the slowest attempt on that wall. `failed` lists zero-based client and origin indices. Controllers follow screens. `errors` counts failures by HTTP status or failure category. Timeouts use `timeoutMs` per request. Any failure or wall exceeding an optional `budgetMs` makes the run exit nonzero even if it recovers later.
- Gateway metrics are published about every two seconds on the existing heartbeat. Admin shows cumulative counters per boot and current gauges. The harness compares fresh samples before and after all rounds by boot ID. Joined or departed instances have no comparable delta. A timeout waiting for samples or no comparable gateways fails a metrics-enabled run. The samples include unrelated traffic, so use a quiet deployment. Intermediate changes can escape observation. Use the dashboard during the drill.
- Reads count authorized cache lookups including prefetch. A 304 or rejected authorization never reaches this counter. Hits are local, joined reads share an in-flight request, peer bytes measure successful inbound tile transfers and served bytes measure outbound peer payloads. Origin reads cover S3 or local MBTiles, including failures. Origin time adds up across parallel reads. CPU time is process CPU milliseconds. Queue peak is since boot. Sampled screen counts come from actual wall sockets, which HTTP clients do not register.
- The first round inherits existing caches. For a cold gateway test use a new fixture or freshly restarted staging gateways. Run the same plan again for warm measurements. Preserve the same routing rules. The tool does not flush caches.

## Controlled failover drill

Set `rounds` to 20 and `pauseMs` to 1000. After several successful rounds record the time and have the staging operator drain or stop one gateway behind the balancers. Watch for failed requests and load shifting to surviving gateways. Restore the instance and check its new boot ID. Repeat separately for a storage failure. Keep one fault per drill.

`recoveredAfterMs` measures elapsed time from the end of the first failed or over-budget round to the end of the next fully successful round, including pauses. A seamless failover can yield no failed rounds. Compare timestamps with the operator log. For actual wall recovery, separately measure WebSocket reconnect, playback drift, decoding, compositing, authenticated device behaviour and controller interactions on real clients.

## Local checks

Run `bun test apps/web/tests/unit/wallLoad.test.ts` for layout, recovery and accounting checks. The [SeaweedFS fixture](SHARED_STORAGE.md#repeatable-test) with a disposable MongoDB replica set also exercises two built gateways and checks cache, peer and origin totals against the client request count.

## Physical wall acceptance

Keep any diagnostics off the audience output. Use a maintenance session with an administrator and record the release, gateway versions, GPU and driver, panel refresh rates, geometry, eye position and capture frame rate. Agree acceptable skew and recovery time with the site before the run.

1. Verify that each of the 64 devices reports a unique 16 × 4 coordinate. Check gateway distribution. Capture cold launch and warm relaunch separately, including the slowest ready screen and any GPU errors. Save the storage report alongside these measurements.
2. From the reference eye, photograph a static grid crossing all horizontal and vertical joins. Repeat with a measured lateral shift and changed eye height. Check for doubled or missing geometry outside the expected bezel masks. Compare against the same pose in the sequential rehearsal.
3. Record adjacent panels with one high-frame-rate camera during a time-coded video, procedural motion and an interrupted camera transition. Include seams across gateway assignments. Count the largest frame offset and divide by the capture rate for a time bound. Repeat after ten minutes. Browser timestamps alone cannot measure panel scanout.
4. With site approval on staging, remove one gateway during motion. Check that controller actions apply once, the surviving owner continues the timeline and returning screens catch up. Record the recovery interval, missing frames and any repeated events. Restore the gateway before the next trial.
5. Keep unresolved timing or geometry defects open until the same physical test passes. Repeat at the three-wall load once available. A successful single-machine HTTP rehearsal only establishes request handling.
