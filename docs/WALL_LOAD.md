# Staging wall load tests

The harness generates simultaneous HTTP requests for a known deep-zoom image through one or more staging load balancers. It times each logical screen from the start of a round until its last tile body arrives. It can also collect gateway counters. It creates no projects, launches no presentations, sends no commands and never stops services.

Use it to answer three questions.

- How long does the slowest screen wait for image bytes?
- How much demand reaches each gateway, its peers and storage?
- Does the surviving deployment continue serving complete rounds during a controlled restart?

## Run a scenario

1. Use a dedicated, published staging fixture accessible without credentials. Check that its root tile and selected rectangle exist. Copy the asset ID, source and zoom from a working `/api/image-tiles/<asset>/<source>/<zoom>/<x>/<y>` URL. Requests follow no redirects. The tool checks status, media type and WebP header.
2. Copy [the example](../apps/web/tools/wall-load.example.json) to a local file called `stage.json`. Replace the reserved example origins and asset details. Use HTTPS origins without paths or trailing slashes. Loopback HTTP is supported. The tool cannot determine whether an origin is production. Confirm the destinations before using `--run`.
3. Start each staging gateway and verify discovery in Operations → Capacity → Gateways and tile delivery. For optional automatic metrics, supply `VIZZY_LOAD_MONGO` through the environment with a database name and read-only find permission on that database's `vizzyClusterMembers` collection. Do not use application write credentials. Without it, use the dashboard alongside the client report.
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

## Movement delivery experiment

Keep the full movement stream enabled. Shadow diagnostics run **only** during an administrator's existing five-minute playback probe. Open **Admin → Walls**, select a wall with a running presentation and choose **Show timing for 5 minutes**. Allow a few seconds for the launch-scoped permission to reach each screen. Stop the overlay to end the experiment early. There is no new service, telemetry upload or default overlay.

The wall visits newly registered, edited and moving layers in its frame loop. Settled layers retain their DOM transforms until invalidated. A viewport change revisits all layers. Maps and motion tracks stay live, as do pending diagnostics, forecast expiry and the suspension period before media eviction. Playback and SDK frame callbacks have independent clocks.

A wall advertises support for timed editor motion by appending 0x28 to its binary clock ping. Editors keep sending the original 0x05 target packet. For capable walls the originating gateway changes the opcode to 0x28 and appends one float64 activation time in server milliseconds and seven float32 start coordinates per layer, all little endian. It samples the previous 100 ms segment at the new activation time, 40 ms after receipt. Gateways relay that same trailer. A single transform grows from 33 to 69 bytes, a batch of N costs 11 + 58N. Older peers and non-editor moves retain arrival-based interpolation.

The wall orders up to 64 pending batches by activation time. A later segment can restore the exact pose even after an intermediate preview was lost. A late segment catches up to presentation time. A replaced layer discards queued moves for its previous configuration, and hydration clears the queue. Clock error, delays beyond the lead, a dropped final preview before commit, or concurrent writers on different gateways can still cause temporary discrepancies. A new originating gateway starts from committed geometry.

The screen processes its real binary move packets normally. A second, local model predicts which records a gateway might have sent. The model covers the sweep from the transmitted start to the target (between successive targets on legacy packets) with an enclosing radius for rotation, mirrored scaling and resizing. It adds a 22% screen margin and keeps a subscription for another 300 ms. Only on the legacy path, a rejoining screen receives a simulated previous-target correction before the next move. The estimate charges 33 bytes for that correction. Initial moves and unknown or unsupported records pass through. Video, maps, external embeds, paths and layers with motion tracks stay on the conservative policy. Hydration, committed edits, playback anchors, clocks and backend state remain unconditional.

Read the figures per screen and launch. The counters accumulate while the probe remains active. Reconnects and new launches start a new sample.

| Indicator    | Interpretation                                                                                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shadow moves | Estimated filtered bytes / received movement bytes including binary headers. Excludes WebSocket, TLS, cluster relay, media and unrelated messages.                                      |
| Missing      | Real padded bounds were visible while the simulated layer was outside.                                                                                                                  |
| Stale        | Simulated bounds would leave a layer visible after the real layer exited.                                                                                                               |
| Drift        | Both were visible and at least one centre, size, rotation or scale coordinate differed by over 0.001 in its own units. This is a sensitive pose comparison, not a pixel mismatch count. |
| Cold         | Completed loads of images or elements that reached the active region before readiness / completed loads, with maximum observed latency.                                                 |
| Waiting      | Cumulative visible layer-frames awaiting readiness for loads started during the probe.                                                                                                  |

These are layer-frame observations. The shadow uses local packet arrivals. It cannot measure transport delays that filtering itself would introduce, reconstruct missing packets upstream or establish physical scanout timing. A previous target alone cannot reconstruct the intermediate pose of an interrupted drag.

### Reproduce without a wall

From the repository root run the two independent experiments.

```sh
bun test apps/web/tests/unit/spatialShadow.test.ts apps/web/src/lib/wallMotion.test.ts
bun --no-env-file apps/web/tools/spatial-delivery.ts
```

The legacy replay compares 64 full-stream renderers with the proposed subscriptions, including delay, reordered moves, a dropped final preview on selected tiles and a reset. A control keeps every packet. Over 20,256 simulated layer-frames the control had zero differences. The candidate used 126,588 of 632,874 movement bytes but produced 26 stale observations and 530 pose differences. An extra 1,920 pixels of margin used 233,112 bytes, removed stale observations and still produced 448 pose differences. Neither configuration passed the continuity check.

The timed replay uses the wall engine with 64 tiles and 300 previews, up to 39 ms of delay and reordered packets. The shadow model selected 260,268 of 1,323,351 bytes with zero additional missing, stale or divergent observations. On the same arrival trace, horizontal positions differed from the first tile by more than 0.001 pixels in 10,080 of 20,032 tile samples with legacy interpolation and 21 with shared anchors. This includes offscreen samples. Dropping one preview on 21 screens produced one different horizontal position sample per affected screen before the next preview restored agreement. This replay uses a shared simulated clock. It has a different delay and loss pattern from the legacy test and cannot establish physical synchrony.

The delivery benchmark uses legacy packet sizes and separates gateway selection from client geometry work. It simulates 512 objects, 16 × 4 Full HD tiles, two gateways and 300 ticks at 16 ms. It compares broadcasting, checking each local screen per moved object and indexing the swept rectangle directly into tile rows and columns. Both selective methods must emit identical records including corrections. Client runs compare visiting the full scene with caching settled geometry and revisiting moving objects until interpolation ends. The synthetic cache models steady movement only. The wall also handles the invalidation cases above.

| Movement trace        | Broadcast bytes | Selective bytes | Screen checks in scan | Local candidate tiles in bins |
| --------------------- | --------------: | --------------: | --------------------: | ----------------------------: |
| One small object      |         633,600 |          63,030 |                19,200 |                           561 |
| 32 small objects      |      20,275,200 |       2,820,609 |               614,400 |                        38,011 |
| 32 wall-sized objects |      20,275,200 |      20,275,200 |               614,400 |                       614,400 |

Both selective methods also visit retained subscriptions and build deliveries. Fewer geometric tests do not guarantee lower gateway CPU time. With 32 moving layers and full delivery, client caching reduced geometry checks from 9,830,400 to 645,120 with matching visibility checksums. The reported microseconds are medians of local elapsed computation time, combined across both logical gateways per tick or averaged per client per tick. Run on an idle host. This harness excludes actual socket writes, browser layout, media, GPU work and rendering. Use it to identify promising strategies, never as a venue capacity estimate.
