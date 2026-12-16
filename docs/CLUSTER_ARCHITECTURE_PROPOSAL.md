# Clustering, failover and project execution

**Proposal for discussion · 13 December 2026 · baseline affdb02e**

Companion to [Project workspaces and on-demand execution](APPLICATION_ARCHITECTURE_PROPOSAL.md). This document proposes guarantees and tests. The current implementation does not provide them.

## Recommendation

Scale Vizzy along two independent dimensions. Add execution nodes to run more projects and background work. Add interchangeable web and realtime gateways to keep the platform available when one fails. Define common ownership and recovery rules first. A pilot with one gateway and two workers can prove placement and recovery before every existing editor and bus feature supports multiple gateways. Production failover requires both dimensions.

Give each independent gallery launch one logical backend with one authoritative writer at a time. Run different launches on different nodes. Allow one application to use many workers for parallel computations. Keep session-specific decisions ordered. Starting six tiles must never start six copies of the simulation.

The current installation has **three walls, including one signage wall, and just over 100 screens in total** behind a pair of load balancers. The screen count and gateway count are independent. See [Wall delivery and spatial subscriptions](#wall-delivery-and-spatial-subscriptions) for the proposed routing and rendering policy.

## Where the current design would break

| Current mechanism                                                                                                                                                                                             | Failure with two web instances                                                                            | Proposed change                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Bus state](../apps/web/src/lib/busState.state.ts) interns numeric scopes and tracks peers, bindings and video state locally.                                                                                 | Different processes can assign different numbers to the same scope. Remote clients miss updates.          | Use stable project, commit, slide, wall and session IDs across processes. Retain numeric handles inside a single process only.                                                                        |
| [Editor departure](../apps/web/src/server/bus/bus.peers.ts) checks local editor counts. [Binding](../apps/web/src/server/bus/bus.binding.ts) serializes requests inside one process and writes wall metadata. | One server can unbind a wall while editors remain on another. Competing binds can complete out of order.  | Route changes through the wall authority with durable conditional updates. Use expiring presence by gateway and scope, with a disconnect grace period.                                                |
| [Portal tokens](../apps/web/src/lib/portalTokens.ts) use local maps and scope numbers.                                                                                                                        | A request routed to a different server loses its authorization context.                                   | Share expiring grants and revocation state. Bind grants to stable IDs and check the current wall generation at the gateway.                                                                           |
| [Scope persistence](../apps/web/src/lib/busState.persistence.ts) saves mutable content from local state. [Yjs](../apps/web/src/server/yjs/yjs.doc.ts) tracks connected peers.                                 | Concurrent saves can overwrite work or lose recent changes. Collaboration can split into isolated groups. | Serialize durable changes per mutable stage head, including slide metadata. Route each Yjs document to one owner and persist updates before acknowledging durability. Rebuild awareness on reconnect. |
| [Signage](../apps/web/src/server/signageRunner.ts) has local timers and target ownership.                                                                                                                     | Multiple runners can issue conflicting transitions.                                                       | Persist playlist position and effective start time. One leased planner per playlist submits transitions through the same wall authority as gallery and live binds.                                    |
| [Job claims](../apps/web/src/lib/jobs/repo.ts) filter on node ID. [Media workers](../apps/web/src/lib/jobs/mediaWorker.ts) use filesystem paths.                                                              | A healthy replacement may lack access to the inputs or be unable to claim the job.                        | Distinguish portable work from work tied to local files or devices. Make artifacts available before allowing placement elsewhere.                                                                     |

Sticky connections can reduce traffic. They cannot establish ownership across a gallery browser, multiple tiles, an operator, HTTP requests and the editor.

## Deployment model

```text
         Gallery, Studio, Portal, controllers, wall tiles
                               |
                   Redundant ingress / load balancer
                      |                       |
                 Gateway A                Gateway B
                      |                       |
           Authenticated command routing and event delivery
                  |                |                |
            Editor owners     Wall owners      Runtime supervisors
                  |                |                |
              Shared MongoDB replica set      Execution nodes
               and artifact storage         CPU / GPU / site-local
```

These are responsibilities. Initially gateways can also host editor and wall owners. Keep project code and build processes outside the web process. Run the supervisor and schedule reconciliation independently of incoming HTTP requests. Multiple supervisors may compete for work using atomic claims. No cluster-wide application leader is required.

| Unit of ownership    | Key                                                        | What must be serialized                                    |
| -------------------- | ---------------------------------------------------------- | ---------------------------------------------------------- |
| Mutable presentation | Project and mutable stage head                             | Edits, snapshots and publication                           |
| Wall                 | Wall ID                                                    | Gallery launch, signage, overrides, unbind and replacement |
| Interactive backend  | Launch ID                                                  | Session commands, simulation clock and authoritative state |
| Background service   | Project and logical service name, plus partition if needed | Feed offset, checkpoint and current output                 |
| Finite job           | Run ID                                                     | Attempt ownership and final publication                    |

Separate three counters. A **binding generation** changes when the wall changes presentations. An **owner epoch** increases whenever responsibility moves between nodes. A **sequence number** orders events within a session. A recovered backend retains its launch ID. A stale controller cannot operate a replacement launch, and a recovered old worker cannot overwrite a newer owner's state.

### Routing and recovery

1. Any gateway accepts a connection and validates the caller. Keep sockets local. Resolve the authoritative owner for a command and forward it with a request ID, deadline and expected generation. Refresh cached routing on rejection or timeout. Retry with the same ID.
2. Persist important state transitions, the command receipt and outgoing event together. Acknowledge durable acceptance only after the write succeeds with the selected durability policy. Slow commands return a run ID. A timeout means the caller needs to query the receipt or retry the same command.
3. Each gateway distributes updates to its own subscribers. Start with a durable event collection and a small number of MongoDB change streams per gateway for low-rate transitions. On gaps, replay retained events or fetch a fresh snapshot. Do not open one database stream per browser.
4. Keep camera drags, cursor positions and replaceable previews on a separate bounded realtime path. Forward once per interested gateway and fan out locally. Drop stale frames for slow clients, then reconcile final state. Use clock anchors for synchronized animation and artifact storage for bulk data. Benchmark before introducing a dedicated broker.
5. On gateway loss, clients reconnect through another gateway and present their last sequence. The session continues if its owner survived. A lost socket is insufficient evidence that a presentation ended.

For a first deployment, use a MongoDB replica set across independent failure domains. Use [conditional single-document writes](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/) for ownership, [majority write concern](https://www.mongodb.com/docs/manual/reference/write-concern/) for durable transitions and transactions for changes spanning multiple records. A transaction must conditionally write the authority record if ownership is stored separately from the result. Reading a lease and later writing an unrelated document leaves a race. Keep a reload path if [change stream](https://www.mongodb.com/docs/manual/changestreams/) history expires.

### Node discovery, heartbeats and direct connections

Use MongoDB for coordination and direct authenticated connections for low-latency delivery. Keep three different signals separate. Today's [peer pings](../apps/web/src/lib/busState.persistence.ts) measure browser connectivity and [job heartbeats](../apps/web/src/lib/jobs/repo.ts) track worker progress. Neither describes the membership of a Vizzy cluster.

| Signal                         | Stored where                                      | What it tells us                                                               |
| ------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------ |
| Instance heartbeat             | One MongoDB record per process incarnation        | Which gateways, owners and workers are candidates for routing and placement    |
| Peer ping and acknowledgements | On each connection, with diagnostic metrics       | Whether this instance can reach another and whether delivery is falling behind |
| Ownership lease                | A durable record per independently owned resource | Which process can commit a change to a wall, session, document or run          |

**Membership.** Register a stable node ID plus a fresh boot ID, internal endpoint, roles, protocol versions, capabilities, readiness and drain status. Refresh a server-timestamped heartbeat. A process restarting at the same address must acquire authority again. Expired membership prevents new placement. Use [MongoDB TTL indexes](https://www.mongodb.com/docs/manual/core/index-ttl/) only to collect old membership records because deletion can lag expiration. Keep resource epoch counters durable across ownership changes.

**Transport.** For a small installation use one mutually authenticated, bidirectional WebSocket per active pair, multiplexed by resource. Connect on demand to owners and subscribed gateways. Include protocol version, sender boot ID, resource key, generation, epoch and request ID or sequence as applicable. Bound queues, coalesce previews and repair gaps from durable state. Connections are disposable. A full mesh grows to 190 links at 20 nodes and 4,950 at 100. Move fanout to a broker if connections, backpressure or routing complexity justify it.

**Authority.** Renew a lease only if the owner boot ID and epoch match and the lease is still valid. Use a conditional atomic update with database time and majority acknowledgement. After expiry, acquisition increments the epoch. An owner that fails to confirm renewal must stop before its conservative local deadline. If the outcome of acquisition is uncertain, confirm authority before serving. Neither a socket vote nor the count of reachable Vizzy peers grants write access. MongoDB's [replica set election](https://www.mongodb.com/docs/manual/core/replica-set-elections/) is separate from Vizzy resource ownership.

| Incident                                                   | Required behavior                                                                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| A loses its direct connection to B, but B renews its lease | Mark the route degraded, reconnect or relay through a healthy path. No takeover.                                                     |
| B still answers pings but cannot renew                     | B stops authoritative operations. A can take over only after expiry and a successful claim.                                          |
| Both sides lose access to majority-confirmed writes        | No new authority. Continue cached display where permitted. Show unavailable controls and keep unsent edits clearly marked as drafts. |
| B reconnects after A took over                             | Reject B's old epoch, discard obsolete queued previews and resynchronize from the current owner.                                     |

For the first pilot, measure heartbeat delay, lease renewal latency, runtime pauses and network outages before choosing timeout values. Short peer timeouts can improve route selection without shortening the authority lease. Alert on disagreements between peer reachability and lease health. Keep a history of claims and rejected stale epochs for diagnosis.

### Split ownership during a network partition

Suppose node A runs launch L under epoch 7. It loses contact with the coordination store but remains connected to some devices. After the lease expires, B claims epoch 8, restores a checkpoint and replays committed inputs. A may still be executing. Every authoritative write, published artifact pointer and outbound command must pass a current-owner check. Gateways reject old epochs. A supervisor that cannot renew stops accepting work before its safety deadline and terminates the old process. Use store time for lease comparisons.

If the cluster cannot confirm ownership, freeze state-changing controls and avoid new launches. The wall can continue a cached visual or locally timed playback for a defined period. Mark stale data and define a fallback for content that must expire. Never promise uninterrupted live data during a partition. Physical devices and third-party services that cannot validate ownership require a separate, serialized adapter or an explicit recovery policy.

## Wall delivery and spatial subscriptions

**Decision proposed for the first cluster release.** Route by presentation scope and wall. Keep the complete lightweight scene and playback state on every screen of the relevant wall. Use geometry to prioritize expensive data and rendering locally. Leave server-side position filtering disabled for live edits. No new broker or spatial database is required.

### Evidence from the current renderer

- The [bus](../apps/web/src/routes/bus.ts) relays binary moves to wall peers in scope. The previous server-side bounding-box filter is disabled. [Video synchronization](../apps/web/src/lib/busState.video.ts) also targets peers by scope, subject to backpressure for noncritical updates.
- The [editor](../apps/web/src/lib/editorEngine.ts) sends a 33-byte single-layer transform with a 16 ms throttle. The [wall engine](../apps/web/src/lib/wallEngine.ts) negotiates [shared movement anchors](WALL_LOAD.md#movement-delivery-experiment) for editor previews. The origin supplies a common start pose and time for each 100 ms interpolation. A 40 ms lead covers short delivery differences. Legacy walls continue to interpolate from local arrival time.
- The [wall renderer](../apps/web/src/routes/wall/index.tsx) calculates padded rotated bounds for moving and invalidated layers and hides offscreen elements via opacity. Hiding an element does not by itself stop downloads or video decoding. [TiledImage](../apps/web/src/components/TiledImage.tsx) already uses a viewport and transform matrix to select image detail.

For scale, at 60 updates per second a single moving layer uses 1,980 payload bytes per second per recipient. Even a hypothetical 100 recipients would total 198,000 bytes per second before framing, encryption, retransmission and other traffic. The relevant recipient count is normally the screens on the affected wall or walls. Measure send-queue delay, frame time, media traffic and decoding before trading correctness for fewer transform packets.

### Three levels of delivery

| Content                                                                                         | Distribution                                 | Policy                                                                                                                                               |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scene inventory, visibility, ordering, deletion, settled transforms, playback anchors and seeks | All relevant screens                         | Versioned state with snapshot repair. Never gate on spatial intersection.                                                                            |
| Drag, resize and rotate previews                                                                | All relevant screens during live interaction | Small absolute samples on a shared timeline. Coalesce superseded previews under pressure. Always deliver the final state or repair by snapshot.      |
| Image detail, map tiles and explicitly partitionable application datasets                       | Screen-selected regions                      | Request only the detail needed for current and likely upcoming views. Keep a usable fallback.                                                        |
| Playing video                                                                                   | All relevant screens initially               | Preserve existing playback behavior during live editing. Optimize decoder participation only after testing first-frame readiness and seam alignment. |

Gateways advertise interest in a stable presentation scope and wall binding. Forward each update once per interested gateway, then distribute to local screens. If two walls show the same slide, share authored edits but isolate session controls. Key subscriptions and cached results by binding generation and scene revision. On reconnect or gateway change, hydrate state before applying newer deltas. Keep independent queues and budgets for each wall so an editing burst cannot delay signage.

### Synchronize motion before optimizing visibility

1. Give each gesture an ID, ordered samples and an absolute final transform. Timestamp samples once at the authoritative source in a shared presentation timebase. Preserve timestamps across gateways. Track clock uncertainty and resynchronize after reconnect.
2. Render the same time between the same pair of samples on each screen. Use a small, measured wall-wide playout delay to absorb jitter. Keep the author's local preview immediate. Avoid restarting an easing animation on every packet. Preserve the editor's rotation direction across angle wraparound.
3. Where samples are missing, bound how long a screen holds its last valid pose and request current state if the gap persists. A final commit or cancellation closes the gesture and supersedes late previews. Ensure the final pose reaches screens the object has left so stale pixels disappear.
4. Evaluate visibility using that frame's interpolated transform and actual viewport. Compare screen clocks and displayed frame times at seams. Network timestamps alone cannot guarantee synchronized physical scanout.

### Resource policy for rotation and movement

Treat resource readiness separately from visibility. A screen may **prepare** content before it intersects, **display** it while visible, then **retain** it briefly after departure. Use different entry and eviction thresholds to avoid repeated allocation at a boundary. The renderer may draw any locally visible layer even when a prediction was wrong.

For a long, thin image rotating 180 degrees around its centre, the starting and ending rectangles can cover exactly the same screens. Halfway through, entirely different screens may be visible. The union of endpoint rectangles is insufficient. For preparation, conservatively sweep the centre path with a radius of half the maximum scaled diagonal over the interval plus effect padding. For an offset pivot use the furthest transformed corner from the pivot. If future motion is unknown, treat prediction as a hint. An arbitrary jump cannot be guaranteed by a finite margin.

| Mode                                    | Suggested first policy                                                                                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live editing on either interactive wall | Keep movement and video synchronization wall-wide. Retain an image preview, prioritize visible detail, and prepare neighbouring detail within memory limits. Never make a drag wait for a subscription round trip.              |
| Stable gallery presentation             | Allow local high-resolution detail selection. Treat scripted animation, camera changes and controller zoom as movement. Return to a stable policy only after motion settles.                                                    |
| Signage wall                            | Start with a known static image layout. If the playlist is predictable, prepare the next entry before its effective time. Leave scrolling, rotating and video entries on the conservative policy until independently validated. |
| Programmable view                       | Allow opt-in region queries for data with a declared coordinate system, revision and fallback. Keep global simulation state and timing available to all screens. Unknown extent means full coverage.                            |

For images, select source tiles from the inverse transform of the clipped screen and keep the preview until matching detail is ready. Cancel stale detail requests by revision. For video, a subscription or metadata response does not establish frame readiness. A future selective decoder policy must account for loading, keyframe seek, decode and drift correction to the shared playback time. If preparation cannot keep up, keep playback warm across the wall or use an explicitly agreed fallback. Never silently accept a blank strip during rotation.

### Rollout and acceptance

The [movement delivery experiment](WALL_LOAD.md#movement-delivery-experiment) now supports offline replay and opt-in shadow comparison on each wall screen. Full broadcast remains enabled.

1. **Baseline.** Record trajectories and timing on the actual three walls. Track per-wall payload and media bytes, queue age, clock offset, frame time, missed frames, input-to-display delay, cross-screen transform disagreement, video time skew and late asset readiness. Keep signage running during the test.
2. **Replay.** Compare the current arrival-based interpolation with shared-time sampling, holding media policy constant. Include slow and rapid rotation, 359° to 1°, mirrored scaling, simultaneous drag and resize, a long thin layer, corner crossings, abrupt reversals, jumps and a dropped final preview. Split adjacent screens across gateways and inject delay and reconnects.
3. **Shadow mode.** Compute proposed resource choices without suppressing delivery. Compare predicted coverage with actual visible frames and measured cold-load times. Count every instance a needed resource would have been missing. Use the full-delivery renderer as the reference.
4. **Canary.** Enable an optimization by wall and media class only after replay and shadow results justify it. Start with static image detail on a controlled test wall. Require no new missing regions or stale pixels in the test set and a measured resource saving without unacceptable latency or skew. Set numerical budgets from venue measurements. Keep a per-wall switch that restores full delivery without redeployment.

## Collaborative undo and redo

**User rule.** Undo reverses my most recent applicable edit in the focused workspace. It preserves other authors' work. Restoring a saved version is an explicit shared action. Undo never rewinds the whole cluster, a running presentation or another person's history.

| Focus                      | History owner                                                                                                       | Continuity                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Slide canvas and structure | Durable operations on the mutable stage head, grouped by author and editing session                                 | Rebuild across gateways using the same authenticated editing session. Separate tabs start independent histories.                   |
| Rich text                  | Existing [text toolbar](../apps/web/src/components/editor/TextEditorToolbar.tsx) and the collaborative text binding | Preserve the local document and undo manager across transport reconnects. Full page reload requires a separate persistence design. |
| TypeScript editor          | Per-file editor history, with local-origin tracking if collaborative                                                | Keep the working document across reconnects. Git restore and reverting a revision are explicit workspace operations.               |
| Running application        | Domain-specific commands supplied by the project                                                                    | Only offer reversal if the application defines it. Cancelling a job or compensating an external action requires its own operation. |

Route the shortcut to the focused surface. An empty text or code history must not silently undo a slide change. For collaborative text and code, [Yjs UndoManager](https://docs.yjs.dev/api/undo-manager) supports filtering by transaction origin. Exclude remote edits, derived text rendering and normalization from the user's undo groups. Do not record a second canvas edit for each derived text update.

### One drag through two gateways

1. Alice drags a layer from x=100 to x=300 through gateway A. Broadcast transient previews using the existing [spatial move path](../apps/web/src/routes/bus.ts). On release, submit one durable move command with a stable request ID. A cancelled drag leaves no history.
2. The stage owner validates permissions and the expected position version. It derives the previous value from authoritative state. Commit the operation, resulting revision, receipt and event atomically under the current owner epoch. Each operation records actor, session, group, stable object identity, changed fields, before and after values or references, and field versions.
3. Bob changes the layer colour through gateway B. Alice reconnects through B and presses Undo. The current owner appends a new operation restoring x=100. Bob's colour survives. Repeating the same undo request after a lost acknowledgement returns its receipt. It cannot undo the next item.
4. Redo targets the accepted undo operation and checks its resulting field versions. A fresh edit by Alice clears her redo branch in that history. Bob's unrelated work does not clear it.

If Bob moved that same layer after Alice, the first version should report a conflict and leave the position alone. Check field versions even if the value has since returned to 300. Offer an explicit reviewed change rather than guessing intent. A later version can support rebasing relative moves where this is unambiguous. Multi-layer actions must pass all preconditions or apply none.

### Persistence and limits

Use one ordered journal per mutable stage head. The owner builds undo and redo candidates from accepted operations and their reversal links. Gateways may cache labels and availability. Validate the exact target operation and current permissions again at execution. Use persistent object IDs or creation generations so an old operation cannot touch a replacement with a reused numeric ID.

Keep deleted content, asset references and text-document identities recoverable for a bounded history window. Do not let undoing an insertion silently delete subsequent work by another person. Track dependencies and block ambiguous inversions. Compact the journal into snapshots only when retained undo references remain resolvable. Autosave is not a history boundary. An explicit restore of a historical snapshot starts a new history generation. Published releases remain immutable.

**Test before rollout.** Disconnect after commit but before acknowledgement, reconnect through another gateway, retry undo twice, race two editors on the same field, undo a grouped deletion, restart the stage owner and redo. Confirm remote text survives local undo and that a retired history generation cannot mutate restored content.

## What project developers must guarantee

Do not require a completely stateless or idempotent backend. Make repeated delivery safe at the points where an operation can be retried. Allow ordinary in-memory state when losing it is acceptable.

| Operation           | SDK and platform contract                                                                                                                    | Developer responsibility                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Query               | May run repeatedly on any compatible replica using a named data revision.                                                                    | Declare whether slightly stale results are acceptable. Keep reads free of side effects.                                                                       |
| Session command     | Deduplicate by launch and command ID. Store request hash, committed result and state version together. Reject ID reuse with different input. | Prefer setting a target value. For relative operations such as advance, use the same command ID on retry and an expected state version when ordering matters. |
| Stateful simulation | Offer checkpoint storage and an ordered input journal. Restore on another worker with the same release.                                      | Declare checkpoint format, seed, clock and replay rules. Persist nondeterministic inputs or mark the session restart-only.                                    |
| Background job      | At-least-once execution with one accepted output per logical run.                                                                            | Checkpoint expensive steps. Stage outputs under an attempt-specific location.                                                                                 |
| External effect     | Persist the intent and its stable operation ID before dispatch. Record the outcome separately.                                               | Use downstream deduplication or reconciliation. If neither exists, expose an uncertain outcome and require a decision before retrying.                        |

**Example.** A controller requests “advance simulation by one minute” with command ID 42. The owner commits minute 11 and the receipt for 42, then crashes before replying. Its successor returns minute 11 for the retry. A different controller deliberately advancing again uses a new ID. Preserve deduplication records for the full retry window and reject expired operations outside that window.

Expose recovery behavior in the project manifest and operator UI. A restart-only application begins again from its initial state. A checkpointed application resumes from the latest completed checkpoint with a stated loss window. A replayable application restores the checkpoint and applies subsequent durable inputs. Replaying state transitions must never resend external effects. A JavaScript heap, active network connection or GPU context cannot be assumed transferable.

## How a scheduled task survives a node failure

Consider a 06:00 route-index refresh with no active presentation.

1. Store an approved schedule with the release digest, project, timezone, overlap policy, missed-run policy and next occurrence. Define daylight-saving behavior explicitly. Several schedulers can notice the same due occurrence.
2. Create one run using a [unique index](https://www.mongodb.com/docs/manual/core/index-unique/) on project, schedule ID and scheduled UTC instant. Persist the run and advance the schedule atomically. A release upgrade cannot create a second run for the same occurrence. Manual submissions use a caller-supplied request ID. Pin the input version at acceptance.
3. An eligible worker atomically claims the queued run, increments its attempt number and receives a renewable lease. It starts only the task entry point in an isolated runtime. No gallery session, wall token or interactive server is required.
4. Worker A finishes 60 of 100 chunks and loses power. Worker B claims the expired run with a higher attempt number. It verifies the last durable checkpoint and resumes. Missing checkpoints imply repeating work. Completed chunks must be addressable from B.
5. B publishes an immutable artifact. A conditional transaction accepts the current attempt, checks cancellation and input freshness, records completion and updates the dataset pointer if appropriate. Late completion from A cannot win. An earlier scheduled run finishing late cannot replace a more recent dataset.
6. A presentation starting during the refresh uses the previous successful version. A live session can opt into a coordinated switch. A frozen presentation keeps its pinned version. Inspect failures and retry exhausted runs through the project UI.

For a continuous feed, store desired state and a durable source offset. Elect one owner per feed partition. Reconnect from the last committed offset and deduplicate repeated inputs. If the source offers no replay, record a gap and refresh from a complete snapshot where available. Do not start one consumer per gateway or wall.

## Placement, scaling and cost

Execution nodes advertise available runtime versions, site, device access, memory, accelerator capacity, health and drain status. A project requests constraints within its approved budget. Enforce hard requirements first, then prefer warm artifacts, proximity and balanced load. Make capacity reservations atomic so simultaneous launches cannot overbook a worker. Never silently move restricted data to another site.

Separate interactive capacity from background capacity. Reserve enough eligible resources to survive the largest failure the installation commits to tolerating. Delay builds and batch jobs before degrading live walls. Scale interactive workers on pending launches and startup latency, background workers on queued work and oldest job age, and gateways on connection count, event-loop delay, bandwidth and delivery lag. Include cold-start time and placement failures in dashboards.

| Problem                                            | Initial policy                                                                                                                                                                                                                                      |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Several independent walls                          | Spread launch owners across nodes. Share immutable datasets and project feeds. Keep operator state separate.                                                                                                                                        |
| One presentation exceeds a node                    | Partition independent computations by region, dataset chunk or simulation component. Return versioned partial results to one coordinator. A single serial simulation requires a larger eligible node or an application-specific parallel algorithm. |
| Only one GPU or site-local device                  | Declare degraded availability. Queue, show a prepared fallback or provision a second equivalent device. More gateways cannot replace missing hardware.                                                                                              |
| Critical exhibition with a tight recovery deadline | Pre-stage artifacts or run a warm standby with side effects disabled. Measure takeover time against the event's budget. Charge the extra capacity explicitly.                                                                                       |
| All wall tiles reconnect together                  | Use jittered reconnects, snapshot caching, bounded queues and staged artifact downloads. Avoid fetching the same large dataset through every gateway.                                                                                               |
| Deployment or host maintenance                     | Drain a node, checkpoint migratable work and move sessions before shutdown. Keep old runtime and SDK versions available while releases depend on them. Defer restart-only sessions or schedule an interruption.                                     |

The existing MongoDB queue is a useful reference for the first pilot. Keep application work in separate collections and capacity pools from media processing. A cluster scheduler can place and restart processes, while Vizzy retains responsibility for session semantics, grants, command receipts and dataset publication. Evaluate a dedicated broker if fanout or replay competes with interactive database writes. A durable workflow engine becomes relevant if task dependencies, long waits, compensation and cross-version retries dominate the implementation.

## Availability and operational limits

**Define what remains available.** Continuing to display the previous frame, accepting operator commands and ingesting fresh data are three different guarantees. Agree on downtime and tolerable state loss for each. Measure recovery as failure detection plus lease takeover, placement, artifact loading, checkpoint restore, replay and client resynchronization. If that exceeds the budget, reduce the expensive stage or provision a standby. Shorter leases alone increase false takeovers.

**Avoid shared points of failure.** Replicate ingress, gateways, the coordination store, release storage and essential data connections across independent hosts. Verify artifact retention, backup restoration and network reachability from replacement workers. A replica set helps with availability. Backups and restore drills address accidental deletion and corruption.

**Account for the venue network.** Start with a single low-latency site. If a venue must operate while disconnected from a central service, define an explicit local authority with cached releases and a bounded offline policy. Avoid allowing both sites to independently control the same wall. Cross-site active operation needs its own design.

**Bound untrusted work.** Apply admission limits as well as per-process limits. Include builds, logs, output storage, network use and retries in project budgets. Enforce permissions at execution and result publication. A revoked project cannot continue through a replacement worker.

## Delivery sequence and acceptance tests

| Stage                        | Deliverable                                                                                     | Evidence required before progressing                                                                                                                                                           |
| ---------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Define invariants         | Stable identifiers, command semantics, ownership records, recovery classes and target workload  | List all process-local authorities, persistence boundaries and eligible failure domains. Agree on recovery and data-loss targets.                                                              |
| 1. Worker pilot              | One gateway, two execution nodes, shared releases and durable runs                              | Kill an import worker, expire a lease, retry a command after a lost response and cancel during publication. Verify one visible result. This stage still has a gateway single point of failure. |
| 2. Redundant Vizzy           | Two gateways, shared Portal grants, owner routing, presence, signage and cross-gateway delivery | Put the editor, controller and tiles on different gateways. Remove one gateway. Verify the wall stays bound, saved edits survive, Yjs converges and one signage transition occurs.             |
| 3. Recoverable presentations | Gallery launch on an eligible node, checkpointing and restoration                               | Race two launches, replace a live owner, partition the old owner and reconnect a tile. Verify stale output is rejected and measure time to usable controls.                                    |
| 4. Capacity and maintenance  | Resource reservations, draining, observability and failure drills                               | Remove a host at peak declared load, trigger database election, delay storage and simulate a reconnect burst. Verify degraded behavior and recovery against the agreed targets.                |

The worker pilot and gateway migration can proceed in parallel after the ownership contracts are agreed. Keep the existing single-instance path until distributed behavior is verified. Never run the old and new authorities against the same live wall simultaneously.
