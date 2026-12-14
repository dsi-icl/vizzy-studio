# Programmable presentations in staging

Phase 10A–10D is available on the integration branch for staging. See the [mixed-slide design](MIXED_SLIDES.md), [staging guide](WORKSPACE_STAGING.md) and [remaining checks](PRESENTATION_LIMITATIONS.md).

This implementation gives each project an implicit workspace. The project repository upgrades version 2 to 3 on read. The project ID identifies its workspace. No source, runtime or Git repository is created by migration. The first edit creates a draft. Legacy slides and existing custom render and controller settings remain usable.

## First element

1. Install the updated Bun lockfile and Git on each gateway. The runtime Docker image includes Git. Use the Bun production server for builds. Give gateways the same replica set, S3 endpoint and bucket. Keep S3 private. Serve Studio and Git through HTTPS.
2. As a project editor open **Project → Code**. Choose **Element**, enter `Clock` and create the file. A single source file is sufficient. Studio discovers the entry from its path. Enter a commit message, choose **Commit all**, then **Build**. The selected element appears in the preview. To preview another client entry open it and build again.
3. In the designer, choose **Insert element** and select Clock. Move, rotate or resize it like a web layer. For a full-stage experience, create a slide entry in Code and choose **Background** on an existing slide or **Add from Code** for a new slide. Place ordinary layers above it. Commit source edits before review.
4. In **Stages**, choose **Review and publish**. Review the combined slide and controller, check global programs and schedules, then publish. Use **Review code** to include code on an otherwise ordinary stage. The gateway builds committed source or loads the existing pin. For a mutable stage it flushes collaboration and freezes a snapshot before pinning. A stale review requires a refresh. A failed attempt can leave a saved revision or pin, while the current publication remains in place.
5. Launch from the gallery. A running wall keeps its revision until relaunched. Only the published release schedules recurring tasks. Republish a previous pin to roll back. To edit independently, open a revision and choose **Edit from this version** with **Use pinned code when available**. Open Code from the fork for its own working tree. The project Code tab defaults to main.

## Backgrounds and navigation

Declare controls as a static literal in the screen entry. The editor reads the declaration without running the entry. Values and cues belong to the placement. For example, use two slides with different destinations and zoom levels.

```tsx
import { defineElement, h, onSlideChange } from '@vizzy/sdk';
export const parameters = { zoom: { default: 2, min: 0, max: 9, label: 'Zoom' } } as const;
export default defineElement(() => {
    const label = <div />;
    onSlideChange(({ current }) => {
        label.textContent = current.cue + ' at zoom ' + current.parameters.zoom;
    });
    return label;
});
```

Within a launch each screen retains the same background when the next slide uses the same entry, unless restart is selected. A different entry, a plain slide or a new launch ends that lifetime. Screen state is disposable. The backend reducer receives retained gallery transitions through `event.transitions` on ticks. The wall journal holds the latest 128 transitions. Checkpointing the navigation sequence with state supports recovery within that window. Signage samples current state. External effects must tolerate retries.

## Wall preview

Studio review approximates a single screen. External embeds may appear as placeholders. For a closer check, choose a layout-compatible test wall with live preview enabled and confirm **Preview selected slide on wall**. This takes over the display for one slide. Live sessions and signage are excluded. Preview does not start production tasks or provide production backend calls. Choose **End wall preview** or let it expire after five minutes. A previous gallery binding can be restored if still published and no newer binding has taken over. Check restoration on staging before using this on an occupied display.

## Source layout and SDK v1

| Role                                               | Default export                                                | Lifetime                                            |
| -------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------- |
| `elements/Clock.tsx` or `elements/Clock/index.tsx` | Render one element                                            | Mounted layer                                       |
| `slides/Globe/screen.tsx`                          | Render a full-stage experience                                | Background or legacy slide layer                    |
| `slides/Globe/controller.tsx`                      | Controller for that slide                                     | Active slide on the controller                      |
| `project/screen.tsx`                               | Per-screen overlay with layout, column and row                | Wall presentation                                   |
| `project/controller.tsx`                           | Project controller, also the fallback for slide controllers   | Controller binding                                  |
| `server/index.ts`                                  | Reducer receiving previous state and an event                 | One leased guest per wall and pinned stage revision |
| `server/functions/lookup.ts`                       | Function receiving input, checkpointed state and task outputs | Fresh guest per call                                |
| `tasks/refresh.ts`                                 | Step receiving job metadata and the previous result           | While its published stage has a schedule            |
| `shared/`                                          | Relative imports                                              | Included in the entry that imports them             |

Use TypeScript, JavaScript, TSX, JSX and JSON for local modules. The virtual compiler accepts relative imports and the injected `@vizzy/sdk` module. There is no npm install step, arbitrary package resolution, React runtime, or external SDK publication. JSX uses the SDK's DOM factory. Build checks syntax and imports. It does not perform semantic TypeScript checking.

```tsx
// elements/Counter.tsx
import { defineElement, h, call } from '@vizzy/sdk';

export default defineElement(async () => {
    const value = await call('count', {});
    return <strong style="font: bold 5vw system-ui; color: steelblue">{value}</strong>;
});
```

```tsx
// project/controller.tsx
import { defineElement, h, dispatch } from '@vizzy/sdk';

export default defineElement(() => (
    <button onClick={() => dispatch({ action: 'increment' })}>Increment</button>
));
```

```ts
// server/index.ts
export default (state, event) => ({
    count: (state.count ?? 0) + event.commands.filter((c) => c.input?.action === 'increment').length
});

// server/functions/count.ts (separate file)
export default (_input, state) => state?.count ?? 0;
```

The element above reads on mount. Call again to refresh a live display. Browser programs run in an opaque sandbox with a message channel to the host. Only the host signs device requests. The command queue accepts up to 32 pending commands of at most 4,096 characters each. Dispatch acknowledges queueing. Commands leave the queue in the same conditional write that saves the reducer state. Treat command data as untrusted. Entry names identify the requested surface, not a user role. Preview calls use empty state and cannot dispatch live commands.

Open **Project → Code → Task schedules**. Set an interval in seconds for each discovered task. Leave it blank to disable that task. Intervals range from 60 seconds to one year. You can edit schedules without changing Git history. Studio checks the configuration revision before saving. Reopen schedules if another editor saved first. Build and pin a new release, then publish it. Scheduling begins when the scheduler sees the published revision.

```ts
// tasks/refresh.ts
export default (_job, previous) => {
    const cursor = previous?.cursor ?? 0;
    if (cursor < 10) return { continueWith: { cursor: cursor + 1 } };
    return { completed: Date.now() };
};
```

A continuation yields until another scheduler pass. The last checkpoint, including an intermediate cursor, is visible in the third argument of functions. A failure can retry. Keep steps idempotent. A 15 second claim and unique attempt ID fence results. Backend leases renew on successful ticks and expire after 10 seconds. An owner change reconstructs the guest from the checkpoint. Guests stop when the binding disappears. A later launch of the same wall and stage revision resumes its saved state. Other walls have independent state.

## Git and HTTP

Use **Code → Git access** to generate a one-hour password. Use your email as username. Keep credentials out of remote URLs and shell history. Revoking passwords removes this user's grants for the project. Permission checks run on each request.

```sh
git clone https://staging.example.org/api/projects/PROJECT_ID/workspace/git
cd git
git pull --ff-only
git push origin main
```

Git Smart HTTP accepts fast-forward updates to main at the existing workspace Git URL. For a fork, replace the final `/workspace/git` with `/workspace/branches/<branchId>/git`. The advertised ref is `stage-<branchId>`. Use the full 32-character branch ID. Clean working copies follow pushes. If the shared draft has edits, commit them in Studio and pull before pushing. A changed file generation during an edit stops synchronisation. Copy outstanding local edits before reloading a conflicted file. CodeMirror uses Yjs updates over versioned HTTP polling. Saving code and undoing an edit are independent of the slide undo stack.

The API base is `/api/projects/<projectId>/workspace/`. Studio uses its normal authenticated session. Send `X-Vizzy-Workspace: 1` on writes and JSON bodies with the version returned by tree. A stale version returns 409.

| Method        | Path            | Purpose                                                                       |
| ------------- | --------------- | ----------------------------------------------------------------------------- |
| GET           | tree            | Current version, files, entries, commit and dirty state                       |
| GET           | files/<path>    | Source and Yjs snapshot                                                       |
| PUT           | files/<path>    | Replace or create using text and version                                      |
| POST          | files/<path>    | Merge base64 Yjs update and version                                           |
| DELETE        | files/<path>    | Delete using version                                                          |
| POST          | commits         | Commit the shared draft with message and version                              |
| GET / PUT     | settings        | Read or replace project SDK and schedules with their own version check        |
| GET           | history         | Latest 50 commits                                                             |
| POST          | builds          | Compile a clean source revision                                               |
| POST          | review / freeze | Validate a stage and save a reviewed snapshot                                 |
| GET           | preview-walls   | List preview targets                                                          |
| POST          | wall-preview    | Start or end a temporary wall preview                                         |
| POST          | releases        | Pin stageCommit, artifact and version                                         |
| POST / DELETE | token           | Issue or revoke Git access                                                    |
| GET / POST    | program / call  | Load client code or invoke a function for an authorized preview or bound wall |

## Backend storage and recovery

After upgrading every execution gateway, rebuild the source and publish a new immutable release. Existing bundles retain their original invocation format. No configuration file or database migration is needed. See the [SDK example](../packages/sdk/README.md#persistent-records).

- The per-wall backend checkpoint is tied to the release and wall. A task has its own checkpoint per release and task name. The host saves the consumed command prefix and navigation cursor with the backend result.
- A project record survives republishing, rollback, branch changes and worker replacement. All running releases in that project share it. Use compatible data formats or distinct collection names across upgrades. Wall records additionally use the wall ID. Only the bound backend can use that scope. Preview, browser code and one-shot functions have no store handle.
- The host sends a bounded snapshot at invocation time. It verifies record versions and commits changed partitions and the fenced run checkpoint in one MongoDB transaction with majority write concern. Use a replica set. No transaction stays open while the guest executes. Unchanged partitions are read snapshots and can advance concurrently. Even unrelated writes to the same partition can conflict. The losing worker drops its guest and retries on a later tick. Retried code can run more than once.
- Back up `workspacePartitions` with `workspaceRuns` and the rest of the project. Each project and each project/wall pair have a separate 64 KiB JSON allowance including metadata, up to 256 records. Each invocation can stage up to 32 changes. The existing guest response limit covers both result and changes. These are initial implementation limits. There is no automatic record expiry or bulk history browser.
- On lease expiry a replacement guest starts from committed state. A paused process must also start fresh if it wins a new lease. The feed owner can differ from a wall backend owner. During handover the public state may be unavailable. Counters in the example measure changes of the latest sampled hash. They cannot measure every transaction on the upstream network.

### Reproduce a worker failure

Set `VIZZY_TEST_MONGO` to a disposable replica set. On an eligible Ubuntu runner execute the following from the repository root.

```sh
bun --no-env-file --conditions=production apps/web/tools/workspace-continuity.ts --crash
```

The harness uses a unique database, a local WebSocket simulator, two wall IDs and two worker processes. It compiles the SDK example, checks task and release continuity, kills the child owner and waits for the real lease timeout. It checks the recovered feed, saved update counter and number of connections. The Linux section reports a skip on ineligible hosts. This exercise covers process loss on one host. A Mongo primary election, network partition and physical wall timing still need separate staging checks.

## Operational limits

- Each gateway stores source blobs, whole Git packs and compiled bundles under `workspaces/<projectId>/objects/<sha256>`. MongoDB holds the versioned head, collaboration data, scoped Git grants, release records and run checkpoints. Without S3, object bytes use MongoDB. Configure storage before authors begin. Copy and verify objects before switching storage modes. Back up the database and bucket together. There is no garbage collector for unreachable objects yet.
- Workspaces allow 200 regular UTF-8 source files, 256 kB per file, 2 MB per source tree, 32 entries and 10 MB per object or full history pack. Large data belongs in media storage. Git rebuilds a temporary bare repository per operation. Gateway Git concurrency is bounded at six.
- Backend functions, services, tasks and compilation require the Linux sandbox described below. Calls can await promises. A single invocation has a five-second limit. Use checkpointed steps for longer work. Return JSON within 64,000 characters. Standard output is reserved for the runner protocol.
- Current deployments support gallery and signage playback. Live editor bindings and static thumbnails do not run project code. Keep project render URLs separate from the built-in wall path. Device and controller behaviour needs a real staging wall drill.

## Configuration migration

The MongoDB config collection stores a unique workspace record per project. Editors can manage schedules. SDK version 1 is fixed. Each build captures the settings and their revision. Pinning verifies the build hash again. A schedule change cannot alter a running or previously pinned release.

On first authorized workspace or Git access, Studio imports a valid legacy root `vizzy.json` once. For a clean repository it adds a removal commit. For a dirty draft it removes the file from the working tree and leaves the draft uncommitted. Previous history and pinned artifacts remain available. Unrecognized legacy content stays visible for manual review. Save the intended schedules and delete that file to unblock builds. Pull before pushing from existing clones. New Git trees containing the retired filename are rejected.

## Read-only Bitcoin example

See [element settings, the built-in Bitcoin starter and restoring releases](PHASE_15.md).

The [SDK and local playground](../packages/sdk/README.md) share Studio's browser SDK implementation. A project editor can read the feed setting at `feeds/bitcoin`. Only an administrator editing the project without impersonation can PUT `{"enabled":true}` or disable it. The setting is live and independent of pinned builds.

While a backend is launched, one gateway per enabled project claims the MongoDB feed lease. Allow that gateway outbound TLS to `ws.blockchain.info` on port 443. The gateway subscribes to unconfirmed transactions at a fixed endpoint. Guests receive summaries in `event.feeds.bitcoin` and have no direct network access. Failover resumes from up to 64 recent hash-deduplicated summaries. Disconnects can leave gaps and a handover can briefly overlap upstream connections. Treat this as a visual sample. Revocation stops new samples on the next configuration check and leaves existing checkpoints intact.

## Linux execution requirements

Use the [packaged supervisor](DEBIAN.md) on Ubuntu 26.04 LTS with rootless Podman. Studio communicates through the mounted supervisor socket. Keep the user service manager and Podman socket on the host.

### Alternative native Bubblewrap runner

Use a non-root Vizzy service account with a functioning systemd user manager, delegated cgroup v2 CPU, memory and process controls, and user namespaces enabled. The launcher expects Linux glibc with Debian-style library paths on x86-64 or arm64, Bun, /usr/bin/systemd-run and /usr/bin/bwrap with --disable-userns support. Tested on Ubuntu x86-64 under WSL with Bubblewrap 0.11.1 and Bun 1.4.4. The standard Vizzy Docker image lacks a systemd user manager. Do not run a privileged container or expose the host service manager to work around this. Use a dedicated Linux gateway for execution.

- Route builds, release pinning and function calls to eligible gateways. These HTTP operations execute locally. Ineligible gateways return 503 and can still serve source editing and already compiled browser code. They skip backend and task claims. There is no unsandboxed execution fallback.
- The compiler and guests get a fresh network namespace, a private PID namespace with read-only procfs, the Bun executable, the dynamic loader, selected shared libraries, null and random devices, and an 8 MiB temporary filesystem. No project directory, service credentials or host network access is provided. Source and results travel over bounded pipes. Persist state through checkpoints.
- Each child runs in its own systemd scope with 256 MiB memory, zero swap, 48 tasks and one CPU equivalent. The launcher checks controllers before starting the sandbox. Resource limits are per guest. Reserve capacity on the host for Vizzy. Bubblewrap shares the Linux kernel. Review the deployment boundary and kernel hardening before accepting untrusted tenants. The optional Bitcoin subscription runs outside the guest.
- These restrictions apply to server-side execution. Browser programs still use the separate iframe sandbox and content security policy. Mixed slide metadata remains a separate design decision.

## Repeatable checks

Use a disposable MongoDB replica set in `VIZZY_TEST_MONGO`. Build the Bun gateway first. Set `CHROMIUM_PATH` to run browser checks. On a host without sandbox support the tests verify refusal. Run them on an eligible Linux gateway to exercise actual compilation and execution. The HTTP fixture uses port 29339 and test-only Better Auth helpers. The [SeaweedFS test](SHARED_STORAGE.md#repeatable-test) repeats the Git and takeover checks against shared storage.

```sh
bun test --conditions=production apps/web/tests/unit/workspace.test.ts
bun --conditions=production apps/web/tools/workspace-smoke.ts
bun apps/web/tools/test-bitcoin-feed.ts
# Optional public subscription for up to 30 seconds
bun apps/web/tools/test-bitcoin-feed.ts --live
bun --no-env-file --conditions=production apps/web/tools/workspace-http.ts
```
