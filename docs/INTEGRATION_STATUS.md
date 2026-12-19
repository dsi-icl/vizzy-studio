# Vizzy integration status

[Operator guide](OPERATIONS.md) · [Permissions and outstanding decisions](PERMISSIONS.md)

[RC5.2, upgrade and rollback](STUDIO_RC.md) · [Physical qualification before merge](STUDIO_RC.md#physical-qualification-before-merge)

**The seven requested workstreams have implementations on `feat/studio-integration`. Acceptance is still open.** The goal is to let projects combine designed slides, versioned code, on-demand backends and scheduled work. Vizzy still renders browser code in sandboxed frames.

Start with [local setup](DEVELOPMENT.md), the [SDK](../packages/sdk/README.md) and [linked media](WORKSPACE_MEDIA.md). The [published SDK](SDK_RELEASE.md) is available on npm and GitHub Packages. Studio also serves a versioned SDK archive for new clones.

See the [application boundary and Git workflow audit](WORKSPACE_BOUNDARY_AUDIT.md) for reproduced branch behaviour, test coverage and acceptance criteria.

## Local acceptance additions

- The [workspace acceptance runner](../tooling/testing/workspace-acceptance.sh) exercises interrupted uploads, Git branch rename, hide and restore, publication and rollback. Run with `--restore` to test concurrent uploads and [retained video originals](WORKSPACE_MEDIA.md#re-encoding-a-project-video) against SeaweedFS and verify recovery into fresh storage. Run separately with `--handover` for worker and gateway replacement. These checks use a single host. Physical wall timing remains unverified.

- The [restart drill](SHARED_STORAGE.md#restart-a-disposable-installation) restores a complete seeded installation into fresh MongoDB and SeaweedFS targets. The [playback check](PLAYBACK_TIMING.md#decoded-frame-drift) measures two browser processes during a degraded clock link. Studio acceptance uses a separate project owner to edit and commit through another gateway before an administrator tests the result.

- [Runtime](PROJECT_RUNTIME_PROPOSAL.md) joins published and bound revisions with the project service owner and archived source. The two-worker rehearsal covers a paused service across owner loss, stale control versions, replay, restart, an older wall binding and more than 50 unrelated leases.
- [Screen Sync Lab](DEVELOPMENT.md#screen-sync-lab) checks GIF, APNG, WebM and programmable background joins with four Chromium processes. Its controlled clock tests complement the live timing probe.
- The [archive rehearsal](SHARED_STORAGE.md#restoring-a-programmable-project-in-a-disposable-fixture) includes a read-only retirement inventory, mixed MongoDB ID representations, local storage and a disposable replicated SeaweedFS installation.

## Product boundary

Vizzy owns the workspace, Studio, SDK, build and release lifecycle, execution, coordination and platform operations. [DO Starter](https://github.com/dsi-icl/do-starter-playground) and [DO Bitcoin](https://github.com/dsi-icl/do-bitcoin-playground) are independent applications. A port can demonstrate the SDK as a separate example project. Neither application is a Vizzy deliverable, a merge target or an acceptance dependency. Their visualisations, domain data and feature backlogs stay with those applications.

The operator catalogue and per-project approvals supply named JSON snapshots. Applications own parsing, deduplication, chart logic and controls. The Studio installer and provider-specific SDK types have been removed.

## How the work fits together

- Initial cluster, storage and deployment work supplies the infrastructure for the original seven workstreams below. Phase 9 extended collaborative canvas editing across gateways while preserving the live bus.
- Phases 10–12 covered [mixed slides and release pinning](MIXED_SLIDES.md), [backend checkpoints and storage](WORKSPACE_STAGING.md#backend-storage-and-recovery) and [collaborative undo](CLUSTER_STAGING.md#canvas-undo-and-redo).
- Phases 13–15 were subsequent, separately agreed improvements to [operational resilience](PHASE_13.md), [developer tooling](PHASE_14.md) and [element settings and release management](PHASE_15.md). They do not imply another phase. Advanced visualisation work has no approved scope.
- [Decision C16](PHASE_10_DECISIONS.md#execution-and-recovery) is implemented with published-only scheduling by default and per-task opt-in for bound releases. Restoring a pin does not migrate data or relaunch walls. Durable offline editing, checkpoint storage changes and selective spatial delivery remain deferred.

## Original workstreams

| Workstream | Available for staging                                                                                 | Remaining acceptance                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Workspace  | Implicit project repository, immutable revisions, MongoDB coordination, SeaweedFS objects             | Validate backups at production scale and define storage retention           |
| Discovery  | Conventions for elements, slides, controllers, applications, functions and tasks. Settings in MongoDB | Confirm ordering, renaming and mixed slides with an author                  |
| HTTP       | File operations, history and optimistic concurrency                                                   | Replay conflicts against independent gateways                               |
| Git        | Project Git remote, named branches, explicit presentation links and revocation                        | Deferred pending a concrete project need or measured performance issue      |
| Studio     | Code explorer and collaborative editor, staff library, OCR and search                                 | Staff acceptance on real projects, storage migration and recovery drills    |
| SDK        | Shared runtime, installed SDK tarball and standalone preview                                          | Independent author pilot and compatibility policy for future SDK archives   |
| Execution  | Rootless guests, functions, leased backend ticks, checkpointed scheduled work, read-only feed         | Measure independent host loss, capacity and task recovery through elections |

Use the [workspace guide](WORKSPACE_STAGING.md) for supported paths and limits. A long task works in bounded steps. Guest memory is disposable. The checkpoint, command queue and current lease are the durable state. External inputs may have gaps or duplicates.

## Deferred Git work

The [current Git limits](WORKSPACE_STAGING.md#git-and-http) are accepted for now. Studio supports [renaming and hiding named refs](WORKSPACE_STAGING.md#rename-or-retire-a-git-branch). Physical deletion, tags, forced rewrites and multi-ref pushes remain deferred. Before changing a ref lifecycle, account for linked presentation branches, drafts and immutable releases. Preserve the MongoDB presentation DAG and existing branch IDs.

Keep the 10 MB push and pack limits and the 128 named branches per project for now. If a port hits a limit or fetch latency becomes a problem, measure representative histories, ref counts and pack reconstruction costs before changing storage. This work does not block execution testing.

## Acceptance possible without physical walls

Use small, independent fixtures to check platform behaviour. The [application proposal](APPLICATION_ARCHITECTURE_PROPOSAL.md#proposed-validation-before-wider-adoption) gives example scenarios. The [cluster proposal](CLUSTER_ARCHITECTURE_PROPOSAL.md#delivery-sequence-and-acceptance-tests) has separate infrastructure checks.

| Scenario                  | Automated evidence                                                                                                                                                                                                                                                                                          | Remaining acceptance                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Shared inputs and owners  | The Linux [continuity fixture](../apps/web/tools/workspace-continuity.ts) uses two wall backends, one loopback WebSocket subscription and two schedulers. It kills the input owner, checks the surviving wall's independent command and verifies a single summary increment and one replacement connection. | Repeat on separate machines, measure recovery and test live provider gaps.            |
| Publication and lifecycle | [Two-gateway release test](../apps/web/tests/e2e/workspace-release.spec.ts) checks replay within each wall, identical keys across walls, overlapping releases, stopping one wall, task policy, soft-deleted media, pin restoration and continuing commands on the remaining wall.                           | Combine a real network partition and an election under ongoing traffic.               |
| Recovery                  | [Offline archive drill](SHARED_STORAGE.md#restoring-a-programmable-project-in-a-disposable-fixture) restores a branch, pack, release pointer, media index, tile and checkpoint to separate targets.                                                                                                         | Repeat the disposable restart drill with production-scale data and independent hosts. |
| Onboarding                | The optional HTTP onboarding test installs from an actual first clone, launches Vite and verifies the Welcome element. The packed SDK test covers hot reload, multiple screens and two controllers.                                                                                                         | Independent author review and future version migration.                               |
| Operations                | Runtime activity reports node labels, lease deadlines, command backlog, checkpoint timing, failures and media processing counts.                                                                                                                                                                            | Long-term telemetry, capacity planning and storage reclamation remain open.           |

These fixtures cover distinct failure modes. No single test simulates every failure at once. The test database and object storage are disposable. Keep production restore, rollout and physical testing separate.

See the [gateway retirement and outage drills](CLUSTER_STAGING.md#rehearse-a-gateway-retirement) and [cross-screen frame measurements](PLAYBACK_TIMING.md#frame-selection-and-seam-regression) for the latest local checks.

## Independent application checks

Starter and Bitcoin were originally rehearsed using source-only ports. Bitcoin now keeps the standalone Vizzy tree on `feat/vizzy-standalone`, independent of the historical website archive. Starter carries its city presets, route data, controls and tiled display. Bitcoin carries historical transaction samples, its own input parser and wall-specific controls. Both were exercised through disposable Vizzy Git origins. The [independent contract](WORKSPACE_STAGING.md#independent-application-acceptance) checked Gallery grants, controller actions, command replay and a screen reconnect on both ports. The Starter run changed city and the Bitcoin run paged through historical transactions. A separate Bitcoin run stepped down the primary of a disposable three-member MongoDB replica set. The published state was readable on the new primary and retrying the same controller action left one receipt. Changing a live metric alone did not produce a visible change on the selected Bitcoin tile without a live input. Neither port replaces its original website. Bitcoin simulates bounded transaction motion on the backend. The separate Micro-LOD project uses the SDK clock for camera curves. See [playback timing](PLAYBACK_TIMING.md). Full website rendering parity, a live data-provider check and the production network are outside this evidence.

## Cluster validation order

1. **Baseline and recovery targets.** Agree on maximum interruption, acceptable unflushed edit loss, tile latency and cross-screen skew. Record a baseline on the three staging walls. Preserve a consistent database and bucket backup.
2. **Workers.** Stop an owner during video, OCR, deep zoom and programmable work. Confirm that a replacement publishes one visible result. Test [upload interruption](WORKSPACE_MEDIA.md#upload-receipts-and-readiness) separately. Shared uploads can resume across gateways during the grant lifetime. Local file uploads stay on one host. Exercise grant expiry, browser restart and interruption during final assembly.
3. **Gateway redundancy.** Put the editor, controller and screens on different machines behind both balancers. Remove one gateway. Check wall bindings, Portal reconnection, signage and text convergence. Exercise canvas updates between independent editor gateways, restart a screen gateway during playback, then verify a saved branch and a pinned release. Check that the same editor tab recovers bounded canvas and slide history on same-origin reconnect. Text history is separate. Measure large-slide checkpoint size and CPU before production.
4. **Recoverable presentations.** Launch the same pinned revision on two walls. Stop one owner, then restore it. Verify independent wall state, stale write rejection, feed takeover and time to usable controls. Repeat with an independent workload.
5. **Capacity and rollout.** Exercise the [wall harness](WALL_LOAD.md) from separate machines with 64 screens × 12 tiles on the largest wall and simultaneous traffic on the other two. Collect raw cold, warm and failover results with the harness. Compare against on-screen recovery with the client retry enabled. Drill storage slowdown, replica election, restart, drain, upgrade and rollback. Decide on movement-aware subscriptions from the measurements.

## Software acceptance on 16 December 2026

- [Cluster](CLUSTER_STAGING.md#test-a-worker-partition-and-two-round-robin-balancers) used two gateways and two independent HAProxy processes on one host. Both frontends alternated requests, excluded the draining gateway, recovered authenticated WebSockets at the same URL and reused the restarted gateway. Four Chromium collaboration tests passed. A separate MongoDB cut affected only the active worker. Publication transferred authority to the new revision, rollback restored the original source and an unchanged-source takeover took 2.43 seconds in one run.
- [Native Git applications](WORKSPACE_STAGING.md#independent-application-acceptance) used signed application commits and SDK 0.8.1. Starter a740302 and Bitcoin 556e3ef passed their respective Gallery, controller, historical or map interaction and panel reconnect tests. MicroLOD 09ac3b2 passed Citadel, spire, terrace and relief on two adjacent 1920 × 1080 Edge panels with the same persistent canvas. Linux software WebGPU reported convergence but returned a blank panel screenshot. Keep the visible-detail assertion.
- The opt-in Bitcoin provider rehearsal on 556e3ef observed data before launch. Draft preview followed the published service. Four late panels reported 61 observations each. After suspending the owner, the successor took over in 2.52 seconds and received another provider sample. All panels reached 69, and the count advanced from 125 to 127 after unbinding. Replaying a command, changing the publication and restoring the original release preserved the expected receipts and history. This single run cannot guarantee delivery of every upstream event.
- Project Info links to Runtime and shows publication, bound walls and service counts. Revision diagnostics distinguish canvas-only presentations from missing releases using the immutable seal. The two-gateway browser checks exercise the link from a published project, the narrow Runtime view and publication rollback.
- A clean [Ubuntu KVM guest](DEBIAN.md#disposable-ubuntu-2604-package-rehearsal) passed installation with both staged Ubuntu dependencies and online Ubuntu package retrieval, rootless Podman, Quadlet generation, package upgrade, downgrade and purge. This was a package rehearsal using placeholder image digests.
- The restore rehearsal used a fresh MongoDB database and SeaweedFS bucket. After restart, the scheduled task advanced from its archived checkpoint. The Gallery loaded the original publication, its controller and the chart on the screen containing its saved centre. An offscreen element can be detached on tile zero.
- [Shared motion timing](WALL_LOAD.md#movement-delivery-experiment) and settled geometry caching are enabled. Movement stays fully broadcast. The administrator-only shadow model measures the potential benefit and risks of filtering.

## Earlier local validation

- The two-wall telemetry drill recovered the shared input and backend in approximately 16 seconds after killing the owner. The restored project fixture read its Git history and indexed media from fresh MongoDB and SeaweedFS destinations. These are single-host checks.
- The local development configuration passed Compose validation. Native services exercised the bootstrap script twice, signed S3 operations, the administration form and local delivery of the verification email. On Windows, `bun run dev:setup` started MongoDB, SeaweedFS and Mailpit with Docker Compose and verified a writable primary and signed storage access. `bun run dev:local` started Studio and the image worker. The Studio bootstrap page returned HTTP 200.

- Two Linux gateway processes on one host passed eight Chromium cases covering editing, undo, mixed slides, dry runs, release retries, runtime controls and rollback. Both external ports also passed their own disposable application run. Separate replica-set tests forced task contention, ownership loss, an interrupted pin and competing publications. These checks used simulated walls and no public provider.

- Phase 15 recorded 440 passing web unit tests, three Chromium release checks, a production build and a local Linux process-loss drill with recovery in about 15.5 seconds. This is a local observation. The release test left the live feed disabled and the recovery drill used simulated transactions.
- Earlier runs recorded 415 passing web unit tests and six Linux agent tests. All 30 selected Chromium checks passed on a fresh disposable database. The Code tab HTTP fixture separately verified Git access, feed controls, schedules and two-client editing.
- Two gateway processes and three SeaweedFS volume servers exercised storage failover locally. The 768-request burst intermittently produced transport refusals. See [the recorded limits](SHARED_STORAGE.md#local-burst-test-limits) before interpreting a clean run.
- Before the provider-specific integration was retired, a live opt-in subscription yielded 24 validated transaction summaries. Competing ownership, recovery and revocation were tested separately with controlled sockets and a MongoDB replica set.
- Ubuntu 26.04.1 under WSL ran all three rootless images with a local replica set and SeaweedFS. The test upgraded the DEB, activated the revised image, rolled back to the previous image set and reactivated. HTTP, worker health, guest invocation and object storage passed after a supervisor restart.
- The SDK tarball installed in fresh Windows and Linux consumers. The packaged playground served its example on Linux. SDK 0.8.1 was published to npm and GitHub Packages.

## Evidence boundary

The [deployment](DEBIAN.md), [shared storage](SHARED_STORAGE.md) and [cluster](CLUSTER_STAGING.md) checks distinguish local evidence from the physical staging gates. Local browser tests and multiple processes on one machine cannot establish availability or capacity across independent failure domains. Production rollout requires a separate release decision.
