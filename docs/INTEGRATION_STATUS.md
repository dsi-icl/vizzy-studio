# Vizzy integration status

Phase 10A–10D, [Phase 11 backend storage and recovery](WORKSPACE_STAGING.md#backend-storage-and-recovery) and [Phase 12 collaborative history](CLUSTER_STAGING.md#canvas-undo-and-redo) are available on the integration branch for staging. See the [mixed-slide design](MIXED_SLIDES.md), [staging guide](WORKSPACE_STAGING.md) and [remaining checks](PRESENTATION_LIMITATIONS.md).

The integration branch is `codex/studio-integration`. The local merge of `codex/review-integration` into `main` preserves history with no changes to the main tree. The implementation is on the integration branch only.

## Programmable presentations

| Workstream | Available for staging                                                                                 | Remaining acceptance                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Workspace  | Implicit project repository, immutable revisions, MongoDB coordination, SeaweedFS objects             | Verify backup and restore of both stores, define retention and reclamation                |
| Discovery  | Conventions for elements, slides, controllers, applications, functions and tasks. Settings in MongoDB | Confirm ordering, renaming and mixed slides with an author                                |
| HTTP       | File operations, history and optimistic concurrency                                                   | Replay conflicts against independent gateways                                             |
| Git        | Authenticated clone, pull, push and revocation                                                        | Exercise independent clients and realistic history within pack limits                     |
| Studio     | Code explorer and collaborative editor, staff library, OCR and search                                 | Staff acceptance on real projects, storage migration and recovery drills                  |
| SDK        | Shared runtime, typed package, standalone preview and Bitcoin example                                 | Verify the publishing scope, publish an approved version and run an external author pilot |
| Execution  | Rootless guests, functions, leased backend ticks, checkpointed scheduled work, read-only feed         | Test host loss, capacity and task recovery during a database election                     |

Use the [workspace guide](WORKSPACE_STAGING.md) for supported paths and limits. A long task works in bounded steps. Guest memory is disposable. The checkpoint, command queue and current lease are the durable state. External inputs may have gaps or duplicates. The Bitcoin example is a sample of recent transactions.

## Cluster validation order

1. **Baseline and recovery targets.** Agree on maximum interruption, acceptable unflushed edit loss, tile latency and cross-screen skew. Record a baseline on the three staging walls. Preserve a consistent database and bucket backup.
2. **Workers.** Stop an owner during video, OCR, deep zoom and programmable work. Confirm that a replacement publishes one visible result. Test interruption during upload separately because resumable transfers still use local storage.
3. **Gateway redundancy.** Put the editor, controller and screens on different machines behind both balancers. Remove one gateway. Check wall bindings, Portal reconnection, signage and text convergence. Exercise canvas updates between independent editor gateways, restart a screen gateway during playback, then verify a saved branch and a pinned release. Undo history resets on reconnect. Measure large-slide checkpoint size and CPU before production.
4. **Recoverable presentations.** Launch the same pinned revision on two walls. Stop one owner, then restore it. Verify independent wall state, stale write rejection, feed takeover and time to usable controls. Port the starter controls and repeat with a second application.
5. **Capacity and rollout.** Exercise the [wall harness](WALL_LOAD.md) from separate machines with 64 screens × 12 tiles on the largest wall and simultaneous traffic on the other two. Collect raw cold, warm and failover results with the harness. Compare against on-screen recovery with the client retry enabled. Drill storage slowdown, replica election, restart, drain, upgrade and rollback. Decide on movement-aware subscriptions from the measurements.

## Local validation

- 415 web unit tests and six Linux agent tests passed. All 30 selected Chromium checks passed on a fresh disposable database. The Code tab HTTP fixture separately verified Git access, feed controls, schedules and two-client editing.
- Two gateway processes and three SeaweedFS volume servers exercised storage failover locally. The 768-request burst intermittently produced transport refusals. See [the recorded limits](SHARED_STORAGE.md#local-burst-test-limits) before interpreting a clean run.
- A live opt-in subscription yielded 24 validated transaction summaries. Competing ownership, recovery and revocation were tested separately with controlled sockets and a MongoDB replica set.
- Ubuntu 26.04.1 under WSL ran all three rootless images with a local replica set and SeaweedFS. The test upgraded the DEB, activated the revised image, rolled back to the previous image set and reactivated. HTTP, worker health, guest invocation and object storage passed after a supervisor restart.
- The SDK tarball installed in fresh Windows and Linux consumers. The packaged playground served its example on Linux. CI is configured to produce the tarball. No registry publication has taken place.

## Evidence boundary

The [deployment](DEBIAN.md), [shared storage](SHARED_STORAGE.md) and [cluster](CLUSTER_STAGING.md) checks distinguish local evidence from the physical staging gates. Local browser tests and multiple processes on one machine cannot establish availability or capacity across independent failure domains. Production rollout requires a separate release decision.
