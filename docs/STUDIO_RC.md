# Programmable Studio release candidate

Start with [installation and recovery](OPERATIONS.md) and the [permissions review](PERMISSIONS.md#review-before-merging-or-deploying).

Use `rc/studio-programmability.5.2` for staging the source of [PR #201](https://github.com/dsi-icl/vizzy-studio/pull/201). The integration base is `8a98d7f8`. This tag does not trigger the stable `v*` image, APT or Pages publication workflow. Verify the signed tag, record the full commit, and build from a clean checkout. Use [the deployment guide](DEBIAN.md) to prepare signed packages and record all three immutable image digests before any rollout. Keep the previous package and image digests available offline.

## RC5 decision and candidate history

**Keep #201 in draft. Stage RC5.2 only.** Obtain independent engineering review and physical qualification before merging. Never move a signed tag to include a fix. Resolve the tag to a commit, check the signature against a trusted signing key and compare all three image revisions with that commit. A tag on the integration fork publishes to the fork's GHCR namespace. It does not publish a stable installer or promote images in the DSI registry.

| Source                          | What changed                                                                                                                                                                  | Evidence and limits                                                                                                                                                                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| RC5 · `81222928`                | Git push reconciliation, per-file conflict resolution, encrypted draft recovery and editor changes since RC4.                                                                 | The Studio container became ready and served the app. After restart with readiness probes alone, a MongoDB asset watcher reopened during shutdown and Docker forced exit 137. Retain for diagnosis only.                                                                       |
| RC5.1 · `495efd8f`              | Start the watcher with its bus shutdown hook. Exercise a gateway with no browser traffic and use the installed probe during the FFmpeg drain drill.                           | The locally rebuilt Studio image exited with code 0 on three stops. The handover drill covered live transcoding, worker replacement, task checkpoints, editor reconnection and gateway rejoin. A subsequent concurrent run exposed a slide-copy revision conflict.             |
| RC5.2 · code through `1a820d8f` | Re-read the committed canvas and allocate fresh layer IDs after a rejected revision check. Stop after three attempts. Unknown write outcomes are never retried automatically. | The slide-copy test holds the HTTP response until the bus delivers the copy. It checks for a serialized server error even on HTTP 200. Run the [concurrent gateway drill](CLUSTER_STAGING.md#test-a-worker-partition-and-two-round-robin-balancers) before site qualification. |

### Upgrade rehearsal and review

- A read-only mount of the stopped development volume supplied an isolated MongoDB copy. The rehearsal counted 12 projects, 20 commits, five walls, nine assets, one Yjs document and one signage playlist. Additional legacy fixtures covered concurrent binding migration, Yjs and signage. A second pass made no changes. BSON replay passed. The roles rehearsal found zero permission differences across four development accounts and 16 fixtures.
- The separate RC5 SeaweedFS rehearsal linked an external Git branch, rolled a publication pin back without moving source, re-encoded an original video, stopped writers and restored into a fresh database and bucket. A browser opened the restored release and verified the scheduled task advanced from its checkpoint. Repeat with the final site backup, including Git history, configuration, keys, device approvals and pending uploads. Verify decrypted browser recovery on its original origin.
- The implementation review covered revision checks, slide history, upload expiry versus revocation, key delivery, snapshot recovery and gateway shutdown. **Independent sign-off remains open.** Compare `rc/studio-programmability.4..rc/studio-programmability.5.2` in a clean checkout. Recheck the [access matrix](PERMISSIONS.md#review-before-merging-or-deploying), Git and visual edits from different gateways, owner changes during continuous execution and the two regressions above. Record reviewer, commit, open findings and disposition.
- Standard PR checks include workspace acceptance. The concurrent HAProxy, handover and storage recovery modes run separately. Single-host measurements cannot establish a production latency bound or availability across failure domains.

### Physical qualification before merge

Record the commit, installer and three image digests, storage and gateway topology, browser and GPU versions, operator and date. Retain captures and results for each step. Stop on lost edits, conflicting owners, inaccessible releases, unexpected access, manual recovery of a drained node or visible playback defects that operators cannot accept.

1. On the 16 × 4 Observatory wall, verify the 64 tile identities, row and column mapping, bezel alignment and continuity across seams. Check the controller, signage transitions and the other two walls. Keep audience diagnostics off unless explicitly enabled.
2. Use both load balancers without affinity. Move and rotate layers across boundaries while editing Code. Push a conflicting change, reconcile from two clients, undo and redo a slide copy, publish and roll back. Confirm the live controller and wall show the intended revision.
3. Compare native video playback and clock behaviour during seek, pause and reconnect. Exercise simultaneous tile requests, media processing and sustained playback. Capture actual WebGPU output inside a sandboxed frame, including device loss and recovery.
4. Drain and restart each gateway in turn. Verify the owner and checkpoint of an off-wall service, the wall backend, in-flight uploads and task execution. Check reconnection through both listeners and perform the separate database election and storage outage drills in staging.
5. Collect sign-off and open issues before changing PR status. Production still requires a tested restore point, a maintenance window and operator approval.

## RC4 merge review

Keep the PR in draft until the reviewers accept the results. Merging updates the [main image channel](DEBIAN.md#choosing-an-image-channel). Verify that staging and production use pinned releases before merging. RC4 adds no schema change over RC3.

- Run `bash tooling/testing/workspace-acceptance.sh` against a disposable replica set. The GitHub Workspace acceptance workflow is manual. Standard PR checks cover a different set of scenarios. The new role test uses an independent project and checks an administrator on one gateway granting and removing processing access for an editor on another. It keeps Code, Studio, Yjs, Gallery and controller connections open. The text editor remains usable under its original project membership.
- The upgrade rehearsal now adds a legacy signage playlist and a binary Yjs update containing concurrent changes to its disposable database. It checks the migrated values, second pass and BSON rollback. The real development source still has no signage or Yjs records. Synthetic records cannot substitute for a site backup.
- Two fresh Ubuntu 26.04.1 KVM guests ran the RC3 Studio, worker and runtime images under rootless Podman. A local signed test repository supplied the installer. Both nodes passed doctor and readiness and advertised separate addresses on the test network. MongoDB and SeaweedFS ran on the first VM. This is a shared failure domain. Direct cross-VM object readback and the service stop/restart exercise remain unverified. Repeat on the final release with separate storage and a production registry before rollout.

The separate SeaweedFS 4.58 loopback rehearsal verified archive restore, Git history and branch recovery, two gateways, 768 tile requests, fallback after a gateway stopped and whole-object and range reads after one volume server stopped. These checks do not demonstrate independent storage failure domains. The OCI promotion script has local tests for channel selection and digest reuse. Confirm the three published digests on the destination registry before consuming a channel.

## Review follow-up on the integration branch

RC5 supersedes this historical review. Keep PR #201 on hold pending independent review and physical qualification. The following evidence applies to the integration branch through `561a9048`. RC4 images do not contain these corrections.

| Area                 | Local evidence                                                                                                                                                         | Remaining acceptance work                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Saving and migration | The cold-writer regression passes. A disposable MongoDB replica set preserved a newer live binding across a stale wall migration.                                      | Split the text and editor sockets across gateways. Save immediately, publish, drain and restart both gateways. Compare every layer, checkpoint and untouched slide.                                               |
| Live rendering       | In the seeded Dual display, one controller vote reached both wall clients and the visual editor. The first tile showed both editable text layers over the application. | Run the extended two-gateway browser suite. Publish a newer version during an existing Gallery launch, roll it back and check controller renewal until explicit relaunch.                                         |
| Operations           | Linux deployment tests passed. A Bun container running the startup script with a test child handled group drain and termination through delayed cleanup.               | Build and run the complete Studio image. Exercise Quadlet stop, mixed-protocol maintenance, rollback, worker shutdown and database elections on staging.                                                          |
| Runtime and media    | Local tests cover playback ordering, pause and remount, and remote reboot counts.                                                                                      | Measure peer clock skew, delayed commands, slow ticks, capacity contention, retry after partial uploads, encoded video properties and private tile request cost. Exercise history growth to the Git pack ceiling. |
| Release decision     | Local checks cover software behaviour only.                                                                                                                            | Obtain independent clearance for the restricted review items. Record candidate image digests and qualify the 64-screen wall with both load balancers before merging.                                              |

Run the Linux acceptance harness as described in [workspace staging](WORKSPACE_STAGING.md). See [operations](OPERATIONS.md#gateway-readiness-and-maintenance) for the readiness and drain procedure. Keep diagnostic overlays disabled outside deliberate tests.

## RC3 rendering and table checks

RC3 includes the RC2 migration below. Upgrading from RC2 requires a fresh frozen install and rebuild. These three dependency changes introduce no database migration. Keep RC2 available for application rollback.

- TanStack Table 9 uses a common feature definition. Verify project search, asset sorting, filtering, column resizing and saved layouts in both grid and table views.
- MapLibre 6 uses a bundled worker. Run `node apps/web/tools/wall-map-smoke.mjs` with Playwright Chromium installed to compare two WebGL crops with a full frame using local GeoJSON. The wall adapter depends on MapLibre camera and placement internals. Repeat this check on upgrades. Shared label placement is bounded to 8192 pixels per dimension and 16 million pixels overall. Larger views use local label placement. Verify real wall seams, labels, rotation and movement separately. Off-axis correction targets Mercator maps.
- Vizzy imports matrices from math.gl 5. Deck.gl and its dependencies retain their supported transitive math.gl 4 versions. The deep-zoom tests exercise the Deck.gl update boundary.

## RC2 upgrade checks

Review [role assignments](ROLES.md) and the [publishing and signage changes](OPERATIONS.md) before opening writes. Run the role rehearsal against a copy of the existing installation. Investigate any difference before rollout. Test a second gateway after changing an assignment and keep the previous binaries offline while custom roles are in use.

Build with Bun 1.4.5, Node 26.15 and the checked-in lockfile. The development stack uses MongoDB 7.0.50 and SeaweedFS 4.58. Back up both stores before upgrading. Schedule any MongoDB major upgrade separately and keep the current data directory on its supported major. Restoring the application alone does not roll back storage changes.

## Review decisions and stop conditions

| Finding                                                                                                                   | Release decision                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main added a port-based HTTP and WebSocket gateway with separate cookies, controllers and public routes.                  | Omit that gateway. Keep legacy URL rendering and proxy settings. Use workspace programs for native applications. Retain the upstream stale-peer fixes and wait for the exact Gallery commit before opening a controller.                                                                        |
| Port-only applications, external callers of `/serve/*`, or proxy-specific upload and mini-controller clients would break. | **Stop** if any exist. Check ingress logs and consumers as well as the project count below. Arrange an explicit URL or native port of each application, then demonstrate both screen and controller flows. No automatic URL inference.                                                          |
| Legacy bindings had no generation and could disappear on restart.                                                         | Startup assigns revision 1 atomically to unversioned walls with a project. It retains complete Gallery and signage references and clears incomplete or live bindings. Rebind live editors. Verify referenced projects, commits, slides and stages exist. Already versioned walls are unchanged. |
| Reverting binaries after new writes can strand newer revisions, artifacts or media.                                       | Plan a maintenance window. No mixed-version writes during this transition. Require a restore test and an agreed recovery point.                                                                                                                                                                 |
| Browser GPU success does not prove that a screen displayed a frame.                                                       | Check a real screenshot and a real app on the target browser. Keep full broadcast enabled. No diagnostic overlays on audience screens.                                                                                                                                                          |

### Migration rehearsal

Use a read-only account on a stopped installation snapshot. Check these counts in its application database with mongosh. Investigate any partial, zero-revision or unknown bindings before cutover.

```js
db.projects.countDocuments({ customPort: { $ne: null } });
db.projects.aggregate([{ $group: { _id: '$_version', count: { $sum: 1 } } }]);
db.walls.aggregate([
    {
        $group: {
            _id: { source: '$boundSource', revision: { $type: '$bindingRevision' } },
            count: { $sum: 1 }
        }
    }
]);
db.walls.countDocuments({ bindingRevision: 0, boundProjectId: { $ne: null } });
```

On a trusted host, supply `VIZZY_UPGRADE_SOURCE` privately with the source database in its URI. Start a separate disposable loopback MongoDB replica set on another port. The example assumes it is listening on 29478. Never run the application against the copy during the rehearsal.

```sh
export VIZZY_TEST_MONGO='mongodb://127.0.0.1:29478/?directConnection=true'
bun --no-env-file --conditions=production tooling/testing/upgrade-rehearsal.ts
bun --no-env-file --conditions=production tooling/testing/roles-rehearsal.ts
```

This small-installation check copies six collections into a randomly named database in memory-sized batches, runs concurrent wall upgrades and repository reads twice, checks BSON stability and replays the original documents. It drops its scratch database on exit. Destroy the disposable replica set afterwards. It loads whole collections into memory. Use the [offline archive and restore procedure](SHARED_STORAGE.md#offline-application-archive) for a full rehearsal including indexes and objects.

Project v2 reads add `workspaceVersion: 1` and advance to v3. Older records first pass through the existing timestamp and stage migrations. Commit schema remains v3. The presentation DAG and Git refs are separate. A first clone can initialise an empty workspace. Check existing nonempty refs before cloning. Old experimental workspaces may import a recognised `vizzy.json` once into settings, creating a housekeeping commit on a clean head. Inspect dirty drafts, branch settings and schedules separately. Media remain in storage. [Copy local assets and MBTiles](SHARED_STORAGE.md#copy-existing-data) explicitly if changing storage. Do not combine this release with a storage move unless that move has also been rehearsed.

## Browser data during upgrades

Browser migrations run on the client when that browser next opens the affected feature. A server upgrade cannot migrate an offline browser. Ask editors to finish syncing or download pending work, then close old tabs before upgrading. Keep the same public origin and browser profile. Do not clear site data to resolve an upgrade issue.

- Studio uses IndexedDB `vizzy-code-recovery` schema 3. Schema 1 drafts acquire a seven-day expiry based on the original update time during the schema 2 upgrade. Schema 3 allows incremental encryption. Opening Code online as the owner on each affected project and source branch migrates matching plaintext records after verifying the encrypted copy. Other accounts cannot migrate them. Old plaintext can remain on disk until migration or expiry cleanup on a subsequent open. This is not a secure erase. Use separate browser profiles for shared machines. Close older tabs if the upgrade is blocked. An unknown schema disables recovery.
- Serve Studio over HTTPS (loopback is supported for development). Preserve the public origin, cookies, Origin and Fetch Metadata headers through proxies. Keep the same `SERVER_CONFIG_ENCRYPTION_KEY` across gateways and securely back it up separately from MongoDB. Preserve the encrypted `studio.recovery` configuration with the database. Losing either may make drafts unrecoverable. The server creates the key on first use and rotates it on demand after 90 days. The previous generation remains available for eight days to cover up to one day of offline writes and seven days of recovery. Opening a copy upgrades its encryption without extending expiry.
- Verify by signing out with a pending copy, checking a second collaborator cannot see it in the same browser and signing the owner back in to review it. Before rollback download pending work. Older clients cannot open schema 3. Reinstall the compatible client and restore matching configuration to recover copies before expiry.
- Vizzy preferences and tab state use `vizzy:browser:` keys and a versioned string envelope. Legacy data is read on first use and copied to version 1. Legacy readers can still read their original keys after rollback. New preference changes do not propagate back to old clients. Deletion removes both copies. Unknown versions are left alone.
- Wall and controller identities already have a separate version 1 key format. Incompatible or corrupt identities are preserved. Check the client version and enrolment before replacing any identity. The upload client owns its own TUS resume format. Vizzy migrates the device identifier without changing its value.
- Include `workspaceActivity` in MongoDB backups. Push and reconciliation events share a transaction with the source update. Earlier events are not reconstructed.

After upgrading, check the same device still connects without approval, verify theme and workspace settings and [review unsent drafts](STUDIO_LIVE.md#recover-unsent-edits).

For future schema changes, append a migration in `packages/ui/lib/browser-storage.ts` and update the theme bootstrap reader where applicable. For drafts increment the database version and add an ordered upgrade step in `apps/web/src/lib/localDrafts.ts`. Test both fresh profiles and older records. Never rewrite an unknown future format.

## Upgrade

1. Record node identities, addresses, routes, active wall/project/commit/slide tuples, published artifacts, Git tips, task sources, queue depth, pending uploads and storage location. Keep the original encryption key, auth and cluster secrets and protected environment files. Verify MongoDB replica-set transactions, stable peer addresses, peer connectivity and consistent storage on all nodes.
2. Freeze edits, Git pushes and publications. Drain pending work and ingress, disconnect live sessions, stop schedulers, gateways and image workers across the fleet. On managed hosts use `sudo vizzy stop`. Confirm no older service manager restarts writers. Save a consistent MongoDB and media backup, including local volumes if applicable. Verify recovery on isolated targets before continuing.
3. Install the reviewed package on one isolated node. On a fresh managed host use `sudo vizzy setup --interface INTERFACE --stdin < /secure/vizzy.env`. On a configured host use `sudo vizzy activate` after installing the package. Activation can start background feeds even with no wall viewers. Keep external effects disabled in rehearsals. Check `sudo vizzy status`, `sudo vizzy doctor` and `sudo vizzy logs`. Inspect startup errors, queues, binding revisions and storage checks before introducing peers.
4. Bring up the matching remaining nodes. Verify each listener and both load balancers with fresh HTTP and WebSocket connections. Keep public writes frozen. Check an existing deck, a custom URL project if used, Gallery launch and controller, Studio save and undo, a Git branch and preview, pinned media, tiles and a single active task owner. Retire one gateway and confirm reconnection without affinity. Compare the recorded release and binding inventory. Reopen traffic only after sign-off.

## Rollback

1. Freeze ingress again. Stop writers, including workers and offline tasks. Record new writes, queued work and external effects. Preserve the failed state separately. If users have written since the snapshot, agree how to recover those changes before restoring.
2. For a failed activation with compatible data, verify the automatic fallback or run `sudo vizzy rollback` on each previously configured node. This switches image references only. For an agent downgrade reinstall the recorded signed DEB with `sudo apt-get install --allow-downgrades ./previous.deb` and activate the matching references. A first installation has no previous managed release. Restore its previous service manager and configuration instead.
3. For an incompatible schema or storage change, keep all services stopped and restore the matching database and media snapshots into **empty targets**. Restore the previous deployment configuration and original keys. Verify object integrity, indexes, publication pointers and task ownership. Reconcile external effects before restarting any feed. Recheck Gallery, Studio and wall playback on one old node, then the remaining fleet. Never run old and new schedulers against separate copies of the same feed.

## Evidence and outstanding acceptance

- The earlier RC4 rehearsal used 12 projects (one v2), 20 commits, five walls and nine assets. No port-based records, Yjs documents or signage playlists were present. Additional wall fixtures exercised Gallery, signage, live and incomplete bindings. Production inventory and a populated backup rehearsal remain required.
- The single-host restore and dual HAProxy drills covered release rollback, fresh storage, HTTP distribution, WebSocket reconnection and collaborative editing. They do not establish independent failure domains or physical wall timing.
- A fresh Ubuntu 26.04 KVM guest ran the local fixture DEB, rootless Podman, Quadlets, Studio, the image worker and supervisor. Three locally built images were loaded offline and the fixture release file pinned to their imported digests. MongoDB ran outside the VM. Storage was local. Setup, doctor, workspace host, two independent guest calls and shutdown passed. One conmon warning referenced a missing memory.events file. Check cgroup monitoring on staging. Registry pulls, signed production APT distribution and multi-host storage failover remain open.
- Run `node tooling/testing/frame-gpu.mjs` with Edge on Windows or Playwright Chromium on Linux. It compares direct, plain frame, the actual opaque workspace host and a nested host. A green GPU readback with a white screenshot fails the check. Edge 158 passed all four on this host. Linux Chromium 149 with SwiftShader read back green but captured white in all four. Check other browser versions, actual display drivers, embedding policies, large geometry and recovery from device loss before relying on WebGPU. Keep the sandbox intact.
- **Before production**, complete the [independent access sign-off](PERMISSIONS.md#review-before-merging-or-deploying) across legacy URL proxying, Portal grant renewal and revocation, project and Git access, SDK capabilities, asset access, administrative actions, guest isolation, approved outbound feeds and audit attribution across gateways. Include role changes and revocation during a live session. This release review does not certify those boundaries.
