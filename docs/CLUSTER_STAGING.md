# Cluster prototype for staging

The prototype starts automatically during the web server's existing startup checks on its first request. One instance works alone. Several instances using the same MongoDB database can discover each other. No broker, object store, container scheduler or new npm package is needed for this test.

**Scope.** Protocol 6 reports each wall's connected screens (position and device) and controller count in the peer ping, so the project Run page, a wall page's screen map, Facility's wall list and its _Needs attention_ counts cover every gateway (decision 95). Facility counts each wall against its own screens (the layout's positions, or its enrolled screens without a layout), and only screens not enrolled on the wall wait to enrol. Every count of connected screens (Facility, Run's Walls table and the editors' wall count) counts each device once, however many tabs or gateways report it, and two devices at the same position twice. Counts merge every peer that has reported; while a registered peer has not (still connecting, crashed, or on another protocol), or a peer's ping left walls out (a ping carries at most 1024 walls), the counts show as partial and a wall is never released as vacant on them. Protocol 5 added canvas replication, hydration and save coordination. It retains shared image tile cache hints and authenticated peer reads in S3 mode. The mesh distributes live, signage and gallery wall bindings, scene changes, motion previews, video commands, controller drawings, bind approvals, project list invalidation and wall presence. Protocol 6 gateways treat protocol 5 peers as incompatible: upgrade every gateway together, following the incompatible-protocol procedure in [Operations](OPERATIONS.md#gateway-readiness-and-maintenance). Use [the rolling upgrade checklist](PHASE_13.md) only between builds of the same protocol. Each wall has an independent monitor lease for diagnostic counts. MongoDB arbitrates binding changes through a conditional revision increment with majority acknowledgement. Each gateway loads the winning project, commit and slide into its own local scope. Peer messages prompt immediate refresh and periodic reconciliation covers missed binding notifications.

**Keep this in staging.** Stop pre-protocol-5 instances before starting this build. A protocol mismatch isolates peer traffic while both versions can still write the same database. Relaunch presentations with legacy unversioned bindings and reissue existing Portal grants. Run the editor convergence test with TEST_SECOND_GATEWAY set to the second gateway URL. Both gateways need the same test database and authentication configuration.

## Distributed work and recovery

- Each enabled playlist has a planner lease on its MongoDB configuration. Gateways check about every two seconds. A lease lasts ten seconds by MongoDB time. The planner commits the current item, phase, deadline and wall changes in one transaction. A replacement preserves a future deadline. If the deadline has passed it advances one step, without replaying every missed transition. A blank interval clears the wall content. Live editor overrides take precedence. An edit to the playlist configuration starts its timeline again.
- Media and tile claims have distinct attempt IDs. Expired attempts cannot renew, complete or fail a job. After lease expiry and backoff a replacement with access to the same storage pool can retry. Shared storage stages originals and pending video inputs locally for processing. MongoDB fencing guards job state and cannot interrupt an already-running filesystem write. Do not give machines with different files the same node ID.
- Portal grants use a hashed random token, a 12-hour deadline, the wall record ID and its binding revision. A TTL index removes expired records. Each gateway checks expiry independently of TTL cleanup. Changing a binding invalidates the grant. Obtain a new token when testing a new launch.
- Open Yjs text documents exchange updates and awareness over the mesh. MongoDB holds one seed per document and versioned snapshots. Competing writers merge and retry. Active documents check for missed state on the existing one-second flush loop. Unflushed edits can be lost if all replicas disappear. Text undo remains local to the editing session.
- Mutable slides acquire a versioned Yjs document on first load. Gateways exchange authored changes even without a wall binding. The gateway checks active slide revisions every two seconds. It merges concurrent checkpoints and retries revision conflicts. A total outage can lose work since the last checkpoint.
- Manual saves ask registered peers to checkpoint the project working copy before saving. A missing acknowledgement fails the save after six seconds. This is a checkpoint barrier for known peers. Edits arriving after a peer replies may land in the next revision. The MongoDB transaction commits the snapshot and working copy together. For ordinary presentations, save a version first; **Publish** points the release at a saved version and never at the working copy (decision 91). For a programmable presentation, commit source changes in Code and use **Review and publish** in Stages. Restoring through a branch creates fresh collaboration state. To restore both code and presentation directly, republish the earlier pinned revision.

## Canvas acceptance checks

1. Start two gateways with different node IDs using the same disposable MongoDB replica set. Set TEST_BASE_URL and TEST_SECOND_GATEWAY to their browser origins. Run the seeded Chromium editor-convergence spec. Check that the saved revision contains the last remote move even after HEAD changes again.
2. Run the cluster-routing harness with VIZZY_TEST_MONGO pointing to a disposable replica set. Check controller overlays, motion, playback recovery and stale binding rejection after restarting the screen gateway.
3. Partition gateway traffic during independent layer edits and restore it. Check both editors and an independently connected wall. Repeat with conflicting fields, an offline deletion and two simultaneous additions. Numeric layer addresses remain 16-bit for binary compatibility. Verify one winner for competing MongoDB address reservations.
4. Measure update latency and checkpoint size on representative slides before rollout. Remote projection currently scans the loaded slide. Multiple gateway processes on a development machine do not establish capacity across a physical wall.

## Canvas undo and redo

Phase 12 separates history by authenticated account and editor tab. Studio keeps a random tab ID in session storage. Editors in separate browser contexts can work under the same account. Reloading the tab or reconnecting to another gateway behind the same origin keeps that ID. Closing the tab, clearing storage or changing browser origins can start a new history. Browsers that copy session storage when duplicating a tab can also copy this ID. Open independent sessions directly for simultaneous work.

**Canvas.** Use **Undo canvas edit** and **Redo canvas edit**, Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z, or Ctrl+Y. Each slide keeps its own history. Grouped drags, keyboard moves, alignment, multi-delete, paste and stacking operations share a gesture ID. Number field edits group intermediate values. The server checks layer identities, locks and changed properties for the entire group before replay. A conflicting step is skipped with a notice. Other properties survive. Rich text and text inputs retain their own undo behavior. Bulk replacement, playback and unsent changes are outside this history.

**Slides.** Use **Undo slide change** or **Redo slide change** beside the Slides heading. This history follows the working copy across slides. It covers creation, duplication, removal, reordering, renaming and programmable background bindings. Removing a slide through history requires unchanged content and ordering. Restoring a deleted slide restores its layers and saved canvas checkpoint. A later edit by another author can block replay. Editors viewing a slide removed by a peer switch to a remaining slide.

**Recovery.** Canvas history travels in Yjs updates and persists with the existing working-copy checkpoint. The MongoDB revision check saves slide history alongside the slide list. Neither history becomes part of a published snapshot or new branch. A gateway can only protect changes it has received. A crash before replication and checkpointing can lose recent edits. Gesture grouping controls undo granularity. A disconnect halfway through a gesture can leave a partially delivered operation. Offline drafts for up to 100 existing layers stay in browser memory and are lost on closing or leaving the slide.

**Retention.** Each tab keeps up to 100 canvas steps per slide. The slide also has a 512-step shared limit to age out abandoned tabs. Slide-list history keeps up to 100 steps per tab, with a shared 768 KiB compressed or 8 MiB uncompressed limit. Oldest steps are evicted first. An oversized deletion may have no recoverable history. Measure representative checkpoints before rollout.

**Layer identity.** A new layer gets a UUID. Existing layers retain the identity already in the checkpoint or derive one from their scoped seed. The editor receives the mapping to 16-bit motion addresses. MongoDB reserves each new address in `canvasAddresses` under the working copy and slide before the gateway accepts creation. A competing request must retry. Ordinary transforms use the in-memory mapping. The host rejects mismatched identities and offline drafts check identity before rebasing. A deleted address stays reserved to avoid applying delayed motion to a different layer. Undo can restore the same entity. Reserve the collection with the same backup policy as working copies. There is no automated removal of orphaned reservations. A slide exhausting all 65,535 addresses needs a fresh working copy. Upgrade gateways together and reload Studio clients.

**Staging drill.** Run `editor-convergence.spec.ts` on two gateways with a fresh disposable fixture. The test carries a tab ID between local ports to simulate a shared origin. It exercises independent histories, field conflicts, reconnect, reassignment, keyboard gesture grouping, slide copying, deletion, replay and competing creation requests. Repeat in staging by dropping a gateway after a checkpoint. Check multi-selection and restored backgrounds on real screens.

## Staging setup

1. Use a dedicated staging database on a replica set. The service needs transaction support and permission to create membership, Portal expiry, Yjs scope and signage target indexes. Use the same application secrets across the deployment.
2. Deploy the same release on three hosts with mutually reachable private network addresses. The production image builds with `NITRO_PRESET=bun`. Keep the internal peer listener off the public load balancers. Peer connections use a shared-key challenge over **unencrypted WebSockets**. Use a private network with encrypted transport underneath when confidentiality is required.
3. Set the variables below if the automatic hostnames and dynamically allocated ports are unsuitable. A fixed private port per host simplifies firewall rules. On a shared host use different ports per process.
4. Make an HTTP request to **each** instance directly or through individual health checks. Open **Operations → Capacity** and read **Gateways and tile delivery**. Confirm one local row and two connected peers with round-trip times. The local gateway can change as the load balancer routes requests. Instance identity includes a fresh boot ID for each restart.
5. Check that changing the published project list on one instance invalidates the list on the other connected instances. Notifications are best effort. Reload after a disconnection. The dashboard counts connected screen sockets, not unique physical devices. Counts are sampled and can lag connects and disconnects.

| Variable             | Default             | Meaning                                                                                         |
| -------------------- | ------------------- | ----------------------------------------------------------------------------------------------- |
| VIZZY_NODE_ID        | Advertised hostname | Human-readable label for the instance                                                           |
| VIZZY_CLUSTER_HOST   | OS hostname         | Private DNS name or IPv4 address each other instance can reach directly                         |
| VIZZY_CLUSTER_BIND   | 0.0.0.0             | Local listen address. Prefer a private interface when available.                                |
| VIZZY_CLUSTER_PORT   | 0                   | Private listener port. Zero allocates a port and registers it automatically.                    |
| VIZZY_CLUSTER_SECRET | SERVER_AUTH_SECRET  | Prefer a separate, randomly generated shared cluster key managed by the deployment environment. |
| VIZZY_TEST_MONGO     | Unset               | Disposable replica set URI for the local smoke test only                                        |

The registry uses `vizzyClusterMembers` and `vizzyWallMonitors`. A refresh runs about every second. Membership and monitor leases expire after five seconds according to MongoDB time. [Programmable service leases](PERSISTENT_SERVICES.md) have separate renewal and recovery timings. TTL cleanup is asynchronous. Restarted processes get new boot IDs. A single connection per pair carries health, presence, binding notifications and presentation updates. No Vizzy master is elected. Incomplete peer connectivity can delay counts until recovery. Expired monitor records remain to preserve epoch history.

## Service takeover during a database election

The Linux `apps/web/tools/workspace-services.ts` rehearsal normally suspends the service owner while checking checkpoint continuity on the other gateway. To force a simultaneous primary election, use a **dedicated disposable** three-member MongoDB replica set named `vizzyCompare` at 127.0.0.1 ports 29479, 29480 and 29481. Wait for both secondaries to be healthy. This test steps down the primary and affects every database on that replica set. Keep development, staging and production databases separate.

From the repository root with the Linux runner prerequisites installed, run the isolated service test.

```sh
export VIZZY_TEST_MONGO='mongodb://127.0.0.1:29479/?replicaSet=vizzyCompare'
export SERVER_AUTH_SECRET="$(openssl rand -hex 32)"
export SERVER_CONFIG_ENCRYPTION_KEY="$(openssl rand -hex 32)"
TEST_WORKSPACE_ELECTION=1 TEST_WORKSPACE_RUNNER=1 NODE_ENV=test BOOT_NETWORK_CHECK_ENABLED=false bun --no-env-file --conditions=production apps/web/tools/workspace-services.ts
```

The test requires a changed primary and a new service owner, resumes the old process, and compares the application count with the durable sequence. It then checks drain, cold recovery, service control retries and pause across worker loss. Process suspension freezes all work on that gateway. An asymmetric network partition can leave both gateways running and needs its own staging test.

## Repeatable local test

With `VIZZY_TEST_MONGO` pointing to a disposable MongoDB replica set, run from the repository root.

```sh
bun apps/web/tools/cluster-smoke.ts
bun apps/web/tools/cluster-routing.ts
bun apps/web/tools/cluster-tasks.ts
```

Each script creates and drops its own uniquely named test database. The smoke test runs three Bun processes on loopback with faster test intervals. Each reports synthetic counts of 14, 18 and 3 screens across three walls. It verifies discovery, the 105-screen total and delivery of a gallery event to the other two processes. It kills the holder of a monitor lease, waits for a higher epoch and the 70-screen total, attempts a stale publication and restarts the process. The restored total must be 105. These numbers exercise aggregation only. There are no browser clients or media streams in this test.

The routing test runs real gateway handlers and peer WebSockets with simulated, already authenticated client connections. It checks two screens on different gateways, an unrelated wall, an editor and a controller. It exercises slide navigation, text, binary motion, seek, drawing, stale messages, unbinding, competing launches and restart recovery. It bypasses browser authentication, load balancers and media decoding.

The routing test also opens Yjs documents in separate processes, checks awareness, concurrent edits, origin-scoped undo and redo, and reloads the persisted result. It issues a Portal grant on one gateway and checks its validity on another before and after rebinding. It does not exercise the Lexical browser toolbar.

The task test kills the active planner during display and checks the takeover epoch, deadline, blank gap, next slide, live override, resume and disable. It races two manual saves and tests recovery of a media job with an expired lease. It does not run a real transcode.

## Live staging check

1. Start with a saved two-slide presentation and media reachable from all gateways. Connect an editor to A, a controller and screen to B and another screen on the same wall to C. Keep a second wall visible as a control.
2. Launch from the gallery and request takeover from the editor. Check denial and approval across gateways. Edit text, drag and rotate an image, seek and pause video, draw from the controller and change slides. Compare both screens and check the control wall remains unchanged. Full-wall delivery stays enabled.
3. Leave an unsaved text change visible. Restart C, reconnect its screen and check it recovers the editor snapshot. Disconnect one screen and verify that the remaining screen stays bound. Unbind and confirm all gateways clear the presentation. Repeat through both load balancers and check the actual gateway distribution in Admin.
4. Configure a separate two-item signage playlist with a blank gap. Watch the planner epoch and deadline on its MongoDB record. Stop its owner during a long slide. Verify the deadline survives, the next gap occurs once and every screen moves together. Repeat during a live override and then release the override.
5. Open a text layer through two gateways. Edit in both sessions, undo one edit, save and reload. Verify both text and the surrounding canvas. Issue a Portal grant on one gateway and use it through the other. Confirm that a rebind requires a fresh grant.
6. Record reconnect time, playback drift and latency under real media and screen load before widening the test.

Binding revisions reject updates from previous launches. They do not order concurrent edits within one launch. Screen and editor presence is sampled, so disconnect cleanup can be deferred during connectivity loss. The active editor can supply a snapshot on reconnect. Losing that editor can lose unsaved changes. Transient drawings and in-flight approvals have no durable replay. A recovered gateway can briefly show saved content while waiting for a snapshot.

## Project workspaces

The [workspace staging guide](./WORKSPACE_STAGING.md) covers project migration, shared Git history, the Code tab, release pinning, backend ownership and scheduled jobs.

## Load and observability

Use the [staging wall load harness](./WALL_LOAD.md) to compare per-screen HTTP completion times with the gateway counters in Operations → Capacity → Gateways and tile delivery.

## Shared storage

See [Shared media and SeaweedFS](./SHARED_STORAGE.md) for production placement, local testing, migration, and the 64-screen burst test. S3 mode removes the shared filesystem requirement for deep zoom. Shared storage also enables a Tus transfer to continue on another gateway before finalisation. File-only installations still require gateway affinity.

## Playback and recovery checks

1. Launch a test presentation through Gallery. Confirm that a new wall, controller reconnect and ordinary slide change display no diagnostic overlay. An administrator can start a five-minute probe for that launch under Administration → Walls. Compare the same 60 Hz reference across adjacent panels. Stop the probe, then relaunch with diagnostics previously enabled. Verify that the old grant does not carry over. See [timing measurements](PLAYBACK_TIMING.md).
2. Run the [shared upload drill](WORKSPACE_MEDIA.md#upload-receipts-and-readiness). During a live staging trial, interrupt a gateway between acknowledged PATCH requests. Observe the resumed offset, exact output, processing state and cleanup after expiry. Test a missing output and a failed job. Check available disk on the gateway assembling the file.
3. Run the [workspace acceptance suite](WORKSPACE_STAGING.md) using a disposable replica set. Check the twelve-owner race, stable operation key and rejection of stale checkpoints. A downstream service must honour that key for retry-safe external effects.
4. Before production, exercise an upgrade and rollback on separate hosts, restore an offline backup into empty targets, replay a pinned release and measure a cold wall launch through both load balancers. Record frame skew, buffering, storage headroom, recovery time and any lost edits. A single-machine run cannot qualify physical synchronisation.

## Cold worker observations

On one Linux host in December 2026, ten consecutive replacements before the change took 3.24–3.99 seconds (median 3.55). Another ten after waking the scheduler on first eligibility, discovery and input readiness took 2.68–3.53 seconds (median 2.93). The intermittent timeout did not recur in those runs. Machine load, MongoDB timing and process startup affect this comparison. Neither sample establishes a failover guarantee. Use the [repeatable diagnostic](WORKSPACE_STAGING.md#ownership-and-readiness) to identify the last observed milestone if a run stalls.

## Gateway shutdown

For a planned Linux rollout send SIGUSR2 to the gateway first. Check that readiness has left the ready state and the load balancers have stopped forwarding new traffic. Let long uploads and media jobs finish before sending SIGTERM. SIGINT uses the same production cleanup path.

The gateway stops new runtime work, closes worker change streams, waits for active request handlers and background jobs, flushes dirty editor scopes, project contexts and pending user activity, and leaves the cluster before closing MongoDB. The process exits naturally. Check the process exit status as well as the gateway log. A listener close alone does not prove the gateway has exited.

The [restore drill](SHARED_STORAGE.md#restart-a-disposable-installation) fails when shutdown needs a forced exit. Its ten-second budget covers the test fixtures. Configure production supervisors for the longest in-flight work you intend to drain. The rehearsal does not establish a bound on long transcodes, streaming responses or MongoDB outages.

### Test a worker partition and two round-robin balancers

On a disposable Linux build host with the workspace test prerequisites, install HAProxy for the rehearsal only. Use a local test replica with direct connections. Reserve loopback ports 29486–29489. The test creates its own databases and removes them on exit.

```sh
export VIZZY_TEST_MONGO='mongodb://127.0.0.1:29478/?directConnection=true'
bash tooling/testing/workspace-acceptance.sh --balanced
```

To include competing workloads after the gateway rejoins, run the following on the same disposable host. The three browser workers use separate projects. They test a Git push during collaborative editing and account changes, live Code and visual editing, and preview backend replacement during lease loss. The visual collaboration checks then run on the same gateways. A skipped test fails the drill.

```sh
for round in 1 2 3; do
    VIZZY_TEST_CONCURRENT=1 bash tooling/testing/workspace-acceptance.sh --balanced || exit 1
done
```

Each round creates fresh fixtures. Record preview latency on both clients and check for accumulating processes, stale sessions and failed shutdowns. Repetition here tests recovery across restarts. Use a separate long-running site test for memory growth and connection lifetime.

The worker fixture gives each of two running workers its own TCP path to MongoDB. It interrupts only the current owner's path during a publication, checks the successor and source revision, restores the old worker, rolls back and repeats the cut without a publication. A separate observer checks that state still matches the durable sequence after rejoin. The election fixture uses a different topology and runs separately.

Two HAProxy processes then serve the same pair of production gateways without affinity. Each listener checks /api/ready, alternates HTTP requests, and opens two authenticated editor WebSockets. The test waits until both listeners exclude a draining gateway before termination. One socket per listener should close with 1012 and reconnect through its original URL while its sibling stays open. Both listeners must return to alternation after restart. Four collaboration checks run through those listeners. X-Test-Node identifies the upstream only in the fixture.

This models a storage partition and planned retirement on one machine. A peer-only partition, abrupt loss of a balancer, site TLS settings, real network latency, Portal reconnects and signage recovery require separate checks. Do not infer availability or capacity from the local timings.

### Rehearse a gateway retirement

Use an isolated Linux checkout with the [workspace rehearsal prerequisites](WORKSPACE_STAGING.md), Chromium, FFmpeg with H.264 support and a loopback replica set. Run the drills sequentially from the repository root. They share ports and disposable browser fixtures.

```sh
VIZZY_TEST_MONGO='mongodb://127.0.0.1:37018/?directConnection=true' bash tooling/testing/workspace-acceptance.sh --handover
bash tooling/testing/workspace-acceptance.sh --outage
```

The handover drill starts a real media worker and requests its shutdown after FFmpeg reports progress. It verifies publication of the MP4 and removal of the raw input. It then suspends a service owner, verifies takeover and clean retirement, kills a successor and checks recovery from its checkpoint. These cases run sequentially.

During the playback phase, two Chromium processes decode a local video and use authenticated editor WebSockets on separate production gateways for binary clock exchange. Two real Studio pages share an editable slide. When the second editor sees the first editor's change, the drill sends SIGUSR2 to the first gateway, waits for draining readiness, checks the survivor and sends SIGTERM. The retiring gateway closes its WebSockets with restart code 1012 before flushing. The clock client reconnects directly to the survivor, which must keep the acknowledged edit. The test restarts the first gateway and runs the editor convergence suite. Direct port selection simulates gateway assignment. This drill does not exercise a physical load balancer, wall device authentication or remote video delivery.

The outage drill needs Docker, MongoDB image `mongo:7.0.50`, SeaweedFS `weed` and free loopback ports 29478 and 29482–29487. It creates its own single-member replica set and local SeaweedFS instance. It ignores any configured test MongoDB URI. After a release and a throttled user activity update it pauses both dependencies for two seconds during shutdown, resumes them, verifies persistence and restores the archive into fresh targets. A clean exit and successful recovery are required. This tests a short service interruption. It does not prove an in-flight object upload survives a prolonged outage. The cleanup unit test separately injects failed storage, watcher and cluster operations and checks that remaining workers finish before disconnect.

On the development host the two gateways exited in three seconds during the brief outage and in one second after restore. A service rehearsal measured 88 ms from planned drain to the next owner's advancing checkpoint and 2.46 seconds for a cold replacement. These figures are observations from a single machine.

## Media owner takeover

The handover drill runs `bun --no-env-file --conditions=production apps/web/tools/worker-takeover.ts` on a disposable loopback Mongo replica set with FFmpeg available. It expires three leases, races two reapers and verifies one accepted result per job on attempt two. It uses actual FFmpeg and OCR workers and exercises Deep Zoom publication using a prepared result. Killing the tile generator mid-pyramid and testing storage loss require separate drills.

## Canvas checkpoint sizing

Run `bun --no-env-file apps/web/tools/canvas-budget.ts` to measure compressed Yjs updates, BSON size and round-trip timings for a synthetic rectangle slide with 100 edits. One Windows run measured 35,467 bytes at 100 layers, 172,919 at 500, 345,167 at 1,000 and 862,775 at 2,500. The last checkpoint used 203,644 bytes of base64. These counts exclude history, other slides and document metadata. They are measurements of this fixture only. The save barrier checks membership at the last acknowledgement and rechecks local dirty scopes. A later edit can still arrive. Revisit slides holding unsent edits before manual save.
