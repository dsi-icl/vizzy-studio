# Programmable presentations in staging

For role assignments and pre-release decisions, see [Who can do what in Vizzy?](PERMISSIONS.md).

For local onboarding start with [the development guide](DEVELOPMENT.md). The [media guide](WORKSPACE_MEDIA.md) covers version binding and tile access.

See the [integration record](INTEGRATION_STATUS.md) for scope and acceptance, [mixed slides](MIXED_SLIDES.md) for the design and [Phase 15](PHASE_15.md) for element settings and release restoration.

This implementation gives each project an implicit workspace. The project repository upgrades version 2 to 3 on read. The project ID identifies its workspace. No source, runtime or Git repository is created by migration. The first edit creates a draft. Legacy slides and existing custom render and controller settings remain usable.

## Routing, permissions and audit

Studio and the SDK use [one entry discovery implementation](../packages/sdk/discovery.ts). Project files define modules. They are never exposed as a public directory of executable scripts. See the [local preview routes](../packages/sdk/README.md#preview-routes) for Vite and CLI behaviour.

| Production surface                           | Routing and authority                                                                                                                                    |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                          | Vizzy Studio home                                                                                                                                        |
| `/wall/?w=lab&c=2&r=1`                       | Wall client. The current binding selects the project and commit.                                                                                         |
| `/controller?w=lab&l=gallery`                | Native controller. Project placement uses the project controller. A slide controller is selected by slide name and falls back to the project controller. |
| `/api/projects/:projectId/workspace/program` | GET the selected entry for an editor preview or the current wall release.                                                                                |
| `/api/projects/:projectId/workspace/call`    | POST an SDK request with the same entry and playback context.                                                                                            |
| `/workspace-host.html`                       | Static sandbox host receiving the selected bundle, context and a MessagePort. It does not resolve projects.                                              |

For live requests the client passes `wall`, `commit` and `entry`. The server checks the current binding and release or an approved, unexpired wall preview. A matching enrolled wall or controller, a matching controller Portal grant or an authorized editor is required. A Gallery device alone cannot fetch a program. Entry labels identify modules and do not confer device permissions. Calls from the project fallback use `controller/Project` for command delivery and receipt keys. For an editor preview the client supplies an artifact hash in `preview`. Source and preview access require project editing rights. Publishing, freezing and wall preview require a publisher outside impersonation. Branch-specific editing uses the optional `branches/:branchKey/` prefix after `workspace/`. A new hostname per project is unnecessary.

### From publication to playback

```mermaid
sequenceDiagram
    participant Studio
    participant Gallery
    participant Wall as Wall tiles
    participant Phone as Native controller
    participant API as Vizzy gateways
    participant Run as Wall backend
    Studio->>API: Publish the stage commit and pinned build
    Gallery->>API: Bind the wall to that release
    API-->>Wall: Binding and slide event via the bus
    Wall->>API: Load the renderer with device identity
    Gallery->>API: Request a controller grant
    API-->>Gallery: Grant for this wall binding
    Gallery->>Phone: Open the native controller
    Phone->>API: Load controls using the grant
    Phone->>API: SDK dispatch via the parent frame
    API->>Run: Queue command for this release and wall
    Run-->>API: Commit public state and checkpoint
    Wall->>API: SDK publicState via the parent frame
    API-->>Wall: Public data for this wall
```

The bus synchronizes binding and slide events. Workspace programs use the parent frame's HTTP bridge for SDK calls. For example a city selection on one controller becomes a command for the release and wall. Each tile reads the same public city and renders its own viewport. Reads are application-driven. The SDK does not open a project WebSocket for each tile.

An eligible runner claims the backend by release and wall. Gateways may serve different screens. The runtime can resume from a committed checkpoint after reassignment. A live process's private memory is not shared across gateways. Scheduled tasks have their own run records and can continue without a bound wall when configured to do so. A Studio review or local simulation does not start the production wall backend.

### Gallery grants and the SDK

1. A Gallery user loads a publication. Vizzy records the selected project, commit and slide against the wall with a binding revision. A Gallery device or administrator requests a controller grant for the current binding. The grant service checks that the wall is bound. A Gallery device scoped to a wall can request a grant for that wall only.
2. MongoDB stores a digest of the temporary grant with the wall record, revision and a 12-hour expiry. Gateways validate it against the current wall incarnation and binding. Changing the revision, removing the binding or expiring the grant invalidates it. For a native controller, Gallery requests a replacement five minutes before expiry and retries a failed renewal every 30 seconds while mounted. It sends the replacement only to its same-origin controller window. The controller checks the parent, origin and wall, updates HTTP calls and swaps bus connections after authentication. The nested program stays mounted. Renewal does not extend the old token. A slide change invalidates the previous revision. When Gallery receives a newer binding revision for the same project and commit, it requests a fresh grant for that launch. Screen joins and disconnects repeat the existing revision and need no new grant. A new launch requires a fresh controller session. Reload the controller after a prolonged outage. While authenticated, controller bus actions must match the current wall, binding revision, project and commit. Legacy external URLs require manual refresh.
3. Gallery loads its native controller with the grant. The trusted controller uses it for the bus and presents it as a bearer grant on controller program and call requests. Vizzy validates those requests independently. An invalid grant on this path cannot silently fall back to a logged-in editor. This path does not authorize source, release management, preview artifacts or screen entries.
4. The nested workspace frame receives code, slide context and a private message port. It calls SDK functions such as `dispatch` and `publicState`. The parent makes the HTTP requests. SDK code never needs the grant or device credentials. Enrollment remains the authentication method for a standalone wall or controller. A Portal grant is not a general SDK permission for administrative Portal operations.
5. The server records the resolved module label in backend commands and scopes idempotency keys to that label. A command sent by a slide-specific controller is distinct from one sent by the project fallback. Audit records identify the Portal wall, device or user. A grant identifies a wall session, not a named human operator.

The legacy custom URL fields are separate. Gallery fills the configured controller URL with the wall and mount location and may append Portal credentials. Use trusted destinations only. A legacy external controller receives its grant in the configured URL and is outside the native SDK frame boundary. The renderer receives `c` and `r` in tiled mode and a full canvas in compatibility mode. It does not automatically receive `w`. For a local pair set the matching wall explicitly on the renderer URL. Neither a custom URL nor the SDK dev server inherits Studio authorization.

### Audit durability

A majority-committed MongoDB transaction now includes the success audit for Gallery grant issuance, workspace release pinning, command enqueue, feed approvals, schedule edits and task cancellation or restart. If the audit write fails, the mutation rolls back. A successful dispatch means the command entered the queue. Backend execution is tracked separately. A duplicate receipt may generate a request log without enqueuing a second command.

Other workspace HTTP logs, including Git, file changes, program reads, function calls, errors and denials, remain best effort. Request bodies, credential values and raw query strings are excluded. Successful asset and public reads do not generate audit writes. The release pin and subsequent stage publication are separate operations. The legacy Portal bind endpoint commits the replacement grant and issuance record together. Its preceding wall change has its own lifecycle.

### Live state delivery

Each gateway watches backend checkpoint sequence changes and reconciles on the existing runtime tick as a fallback. It batches active run reads, filters by published project, commit, wall and current binding, and sends only changed public projections to local wall and controller peers. A new connection receives the current projection even if it did not change. The SDK filters named fields inside the frame. Keep public payloads small. Network fan-out still scales with screen count and snapshot size.

See [SDK delivery semantics](../packages/sdk/README.md#live-state-events-and-cues) for replay windows, scheduled cues and the limitations of local simulation. Physical wall timing and distributed load testing remain staging work.

The disposable HTTP harness checks guest and signed-in requests against a running gateway. The access fixture also supplies device and Portal contexts after authentication to exercise binding, permission, command and audit behaviour. The separate external application browser test exercises enrolled devices, Gallery issuance, the nested controller and audited delivery through a running gateway. The packed SDK browser test exercises grid and standalone paths, controller fallback, wall separation and command delivery.

## First element

1. Install the updated Bun lockfile and Git on each gateway. The runtime Docker image includes Git. Use the Bun production server for builds. Give gateways the same replica set, S3 endpoint and bucket. Keep S3 private. Serve Studio and Git through HTTPS.
2. As a project editor open **Project → Code**. Choose **Element**, enter `Clock` and create the file. A single source file is sufficient. Studio discovers the entry from its path. Enter a commit message, choose **Commit all**, then **Build**. The selected element appears in the preview. To preview another client entry open it and build again.
3. In the designer, choose **Insert element** and select Clock. Move, rotate or resize it like a web layer. For a full-stage experience, create a slide entry in Code and choose **Background** on an existing slide or **Add from Code** for a new slide. Place ordinary layers above it. Commit source edits before review.
4. In **Stages**, choose **Review and publish**. Review the combined slide and controller, check global programs and schedules, then publish. Use **Review code** to include code on an otherwise ordinary stage. The gateway builds committed source or loads the existing pin. For a mutable stage it flushes collaboration and freezes a snapshot before pinning. A stale review requires a refresh. A failed attempt can leave a saved revision or pin, while the current publication remains in place.
5. Launch from the gallery. A running wall keeps its revision until relaunched. Recurring tasks follow publication by default. See [task lifecycle](#task-lifecycle) for opt-in behaviour. Republish a previous pin to roll back. To edit independently, choose **Edit from here** on a version in Versions: it opens a new branch from that version's pinned code. Source and Edit follow the branch chosen in the Studio bar; they default to main.

## Backgrounds and navigation

Declare controls as a static literal in the screen entry. The editor reads the declaration without running the entry. Values and cues belong to the placement. For example, use two slides with different destinations and zoom levels.

```tsx
import { defineElement, h, onSlideChange } from '@dsi-icl/vizzy-sdk';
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

| Role                                               | Default export                                                   | Lifetime                                            |
| -------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| `elements/Clock.tsx` or `elements/Clock/index.tsx` | Render one element                                               | Mounted layer                                       |
| `slides/Globe/screen.tsx`                          | Render a full-stage experience                                   | Background or legacy slide layer                    |
| `slides/Globe/controller.tsx`                      | Controller for that slide                                        | Active slide on the controller                      |
| `project/screen.tsx`                               | Per-screen overlay with layout, column and row                   | Wall presentation                                   |
| `project/controller.tsx`                           | Project controller, also the fallback for slide controllers      | Controller binding                                  |
| `server/services/Prices.ts`                        | Project service receiving its last checkpoint and approved feeds | Published default stage, always or on demand        |
| `server/index.ts`                                  | Reducer receiving previous state and an event                    | One leased guest per wall and pinned stage revision |
| `server/functions/lookup.ts`                       | Function receiving input, checkpointed state and task outputs    | Fresh guest per call                                |
| `tasks/refresh.ts`                                 | Step receiving job metadata and the previous result              | While its published stage has a schedule            |
| `shared/`                                          | Relative imports                                                 | Included in the entry that imports them             |

Use TypeScript, JavaScript, TSX, JSX and JSON for local modules. The virtual compiler accepts relative imports and the injected `@dsi-icl/vizzy-sdk` module. There is no npm install step, arbitrary package resolution, React runtime, or external SDK publication. JSX uses the SDK's DOM factory. Build checks syntax and imports. It does not perform semantic TypeScript checking.

```tsx
// elements/Counter.tsx
import { defineElement, h, call } from '@dsi-icl/vizzy-sdk';

export default defineElement(async () => {
    const value = await call('count', {});
    return <strong style="font: bold 5vw system-ui; color: steelblue">{value}</strong>;
});
```

```tsx
// project/controller.tsx
import { defineElement, h, dispatch } from '@dsi-icl/vizzy-sdk';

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

For commands that may need retrying, supply a stable key to `dispatch(input, key)`. Generate it once per intended action. The gateway retains the last 128 keyed receipts per release and wall. Keys are scoped to the entry, with a maximum of 128 characters. Reusing a key with the same serialized input returns the original queue acknowledgement. A changed payload returns a conflict. Old receipts can expire from the window. For durable business identity, also validate an application operation ID in the backend and store it transactionally with the result.

## Task lifecycle

Open **Project → Runtime → Tasks and feeds**. Set an interval in seconds for each discovered task. Leave it blank to disable that task. Intervals range from 60 seconds to one year. You can edit schedules without changing Git history. Studio checks the configuration revision before saving. Reopen schedules if another editor saved first. Build and pin a new release, then publish it. Scheduling begins when the scheduler sees the published revision.

```ts
// tasks/refresh.ts
export default (_job, previous) => {
    const cursor = previous?.cursor ?? 0;
    if (cursor < 10) return { continueWith: { cursor: cursor + 1 }, progress: (cursor + 1) * 10 };
    return { completed: Date.now() };
};
```

A continuation yields until another scheduler pass. The last checkpoint, including an intermediate cursor, is visible in the third argument of functions. A failure can retry. Keep steps idempotent. A 2.4 second lease and unique attempt ID fence results. In-flight invocations renew every 600 ms. See [persistent services](PERSISTENT_SERVICES.md) for deployment authority, checkpoint contracts and recovery. An owner change reconstructs the guest from the checkpoint. Wall guests stop when the binding disappears. A later launch of the same wall and stage revision resumes its saved state. Other walls have independent state.

A scheduled invocation gets one `job.operation` across continuation, retry, worker takeover and store contention. The next recurring invocation gets a new identifier. `job.run` identifies the schedule. Report integer progress from 0 to 100 on a continuation. Store the final result under the operation ID if callers need a stable result address. The guest can run more than once. Only the current owner can commit a checkpoint and staged store writes. This guarantee does not cover arbitrary external effects.

- **Published only** is the default. Use it for shared jobs. Republishing resumes that release's own checkpoint and due time. Different releases have independent cursors. For a shared cursor use a versioned project record.
- **Keep running while this release is on a wall** allows overlapping releases. Each opted-in release has one schedule regardless of wall count. Gallery and signage bindings count, including a disconnected screen whose binding persists. Clearing the last binding retires an unpublished schedule. An archived stage or deleted project cannot authorize a new result. Use compatible record schemas or separate collections across versions.
- **Cancel schedule** in Code's runtime panel discards the task cursor and stops recurrence for that pinned release. The current bounded step may finish computing, but loses write authority. Committed project records remain. **Restart** creates a fresh invocation at the next eligible tick. Only non-impersonating publishers with project edit access can change schedules at runtime. Cancellation survives republishing the same pin. Removing a task in a newer release does not revoke opt-in work on an older bound release.
- **Recovery during publication.** The client sends a stable request UUID for a freeze retry. The snapshot and Mongo parent update are transactional. Sealing the saved snapshot and inserting its immutable pin share a second transaction. Publication compares the expected stage pointer. Repeating the same target is harmless. A competing change to another target requires a fresh review. Interrupted steps can leave a valid saved snapshot or unpublished pin. They do not redirect existing walls. Restoring a pin changes future launches, without restoring database records.

## Working in the Code tab

Project editors, owners and administrators can open **Code**. For a new repository, choose **Edit in Studio** to create and open the example or **Develop locally** to see the clone and preview commands. Choose **New file** for a blank start. To bring an existing repository, read the push instructions below before cloning.

- Use the branch name at the top left to switch sources, create a branch from a commit or manage a named Git branch. **History** shows commits for the selected source.
- Choose **New file**, type a relative path such as `shared/format.ts` and press **Enter**. **Escape** cancels. The plus button beside a folder starts a file inside it. As in Git, a folder appears with its first file and disappears with its last.
- For starter code, choose a template from **Blank file** in the inline form. Studio shows the destination before creating the file. Changes go into the shared draft on the current branch.
- Drag the dividers beside the explorer and preview to resize them, or focus a divider and use the arrow keys. The browser remembers each layout. On narrow screens the panes stack vertically.
- Filter by file or folder name and press **Enter** to open the first editable match. In the tree, use **Up** and **Down** to move, **Left** and **Right** to collapse or expand folders, and **Enter** to open a file.
- Use **Delete file** beside the open path to remove it from the shared draft after confirmation. Saved commits and published releases keep their copies. **Linked media** references project uploads.
- **Saved draft** means the shared file has synced to Studio. **Commit changes** records the entire branch draft, including collaborators’ changes. The footer shows the latest Git commit and the publication status of the default presentation stage. These identifiers belong to different histories.
- [Draft previews](STUDIO_LIVE.md) update automatically, including on live editing walls. Use **Preview & release** for visual entries and **Test & release** for server code. Commit your changes before using **Pin release** to attach a build to a saved stage revision. Publish separately in **Stages**. Gallery playback stays pinned.
- Press **Ctrl+Space** or type a dot for member suggestions. Hover a symbol to see its signature. The first request loads TypeScript in a browser worker. Suggestions cover the open file, browser types and the Vizzy SDK. Types from other project files and third-party dependencies still require a local IDE.
- Each Code tab previews its selected entry as soon as the shared draft compiles. Compilation errors appear over the bottom of the editor and the last working preview stays visible. A bound wall coordinates the switch across displays separately. Backend commands still require the matching preview session to be active.
- **Task settings** opens **Run** in the same tab for this source branch. Edit schedules under **Tasks**, service modes with **Modes…** and feeds under **Feeds**. Schedules and modes apply on release. Changes to project feed permissions can affect running code on its next tick.

## Git and HTTP

Open **Clone repository** in the project header or **Code → Develop locally**. Copy the command or URL for your selected source branch. Use **Generate password** to create a one-hour password. Use your email as username. Keep credentials out of remote URLs and shell history. Revoking passwords removes this user's grants for the project. Permission checks run on each request.

```sh
git clone https://staging.example.org/api/projects/PROJECT_ID/git
cd git
git pull --ff-only
git push origin main
```

Project IDs remain stable when a project is renamed.

### First clone

For a new or existing project with no workspace history, branches or edits, the first authenticated Git read creates one audited commit on `main`. Git uses the same upload-pack discovery for clone, fetch and `git ls-remote`, so any of these can initialize the repository, even if the subsequent transfer is cancelled. Concurrent clones share the same commit. Opening a project, generating a password and advertising a push leave the repository untouched. **Edit in Studio** performs the same initialization without a Git client.

Run `bun install` and `bun run dev` in the clone. The generated Vite configuration loads the SDK playground at `/`. The SDK tarball is served by the originating Vizzy installation at `/sdk/vizzy-sdk-<version>.tgz` using its configured public origin. Vite comes from the package registry. Keep the SDK URL reachable. After moving hosts or retiring an SDK version, update the URL and lockfile in existing clones.

The Welcome element copies the project title and organisation once. It does not take over playback. Add it to an editor slide, then review and publish through Stages. Later project renames leave the source unchanged. Studio supports collaborative editing, drafts, commits, source branches, history and previews. Use an external editor for local tooling and Git merges.

### Bringing existing source

**Push before fetching or listing remote refs** to preserve your existing history. If a Studio draft already exists, commit it before cloning to include it. An existing named branch also suppresses initialization.

Use one Git remote for each Vizzy project. The project URL advertises visible committed source heads available to a project editor. A project can accept its first push on a named branch. Until main exists, clone with `--branch` or explicitly check out a remote branch. To keep an application's upstream separate, run these commands from its source-only port checkout.

```sh
git remote add vizzy https://staging.example.org/api/projects/PROJECT_ID/git
git push -u vizzy HEAD:refs/heads/feat/chart
git fetch vizzy
git branch -r
```

### Source and presentation history

| Operation                            | Source history                                           | Presentation history                                      |
| ------------------------------------ | -------------------------------------------------------- | --------------------------------------------------------- |
| Push a fast-forward or a local merge | Update one branch tip and retain Git parents in its pack | No new slide revision or deployment                       |
| Open a branch in Edit                | Keep the same stable source branch ID                    | Create the branch's working copy from main's on first use |
| Edit from an earlier version         | Create a new branch from the version's pinned source     | Preserve the presentation parent edge                     |
| Publish a reviewed version           | Record the exact source SHA and built artifact           | Attach a release pin to the reviewed presentation         |

Each branch pairs slides with code. Treat the release pin as a reproducible selection. Two presentation children may deliberately share one source draft. Merging their Git branches cannot resolve the ordering, positions or conflicts of their slide layers. Review the presentation separately and publish again to pick up a new code tip. Keep slide undo local to presentation editing. A user undo must never rewind a shared Git ref.

Git stores code ancestry, including merges you make locally. MongoDB stores slide revisions, parent edges and stage pointers. A Git push changes only a source head. In Code, create a named source branch from a clean commit or switch branches. In the presentation version viewer, select **Link feat/chart** and choose **Edit from this version** to create a presentation child attached to that source. Explicit links share one draft. Promotion changes the stage HEAD independently of Git. Without an explicit link, editing the current stage continues it. Forking an earlier version creates independent code, with the option to use its pin. Review and publish pins the source SHA and artifact. Restoring a pin leaves Git and already bound walls alone.

**Compatibility.** The existing Mongo `workspaceBranch` value is the stable ID. A missing ID selects main. Existing forks keep their `stage-<32 hex digits>` names. Clone any branch through the same project remote using `git clone --branch <name> <url>`. Named branches store the Git name alongside a generated ID. Prefix branch-specific HTTP paths with `branches/<id>/`. Pass IDs to Studio links, never display names.

### Rename or retire a Git branch

In Code, select a named branch, enter the new name in **New source branch** and choose **Rename branch**. Publishers can also use **Hide from Git** and **Restore in Git**. These changes require editor access, publisher permissions and a non-impersonated session. Studio checks the workspace version and records the change with its audit entry in one transaction. Main and automatic stage refs are protected.

The stable branch key continues to identify the source for linked presentation children. Renaming preserves the draft, pack, schedules and release pins. Local clones can run `git fetch --prune origin` and then `git branch --set-upstream-to=origin/feat/new-name` from the corresponding local branch. A renamed branch frees the old name. Hiding retains the name and counts against the branch limit. Hidden branches stay editable and linkable in Studio. Git omits the ref and rejects pushes to that name. Existing clones and shared history can retain the objects. Hiding does not revoke access or delete data.

**Git limits.** Use one fast-forward branch update per push. Merge locally and push the resulting commit. Git deletion, forced rewinds, tags and multi-ref updates are unsupported. There are up to 128 named branches per project. Use slash-separated ASCII names of up to 128 characters. Main, HEAD, automatic stage names, case collisions and path-prefix conflicts are reserved. The tip must use mode 100644. Up to 200 regular UTF-8 files are allowed. Ordinary source files and edits in Studio are capped at 256,000 bytes per file. Git accepts up to 1,500,000 bytes for a vendor/<name>.js bundle and 8,000,000 bytes per file under assets/. All non-asset files together must fit in 2,000,000 bytes. The entire tree must fit in 9,000,000 bytes. Keep media in the asset library. The push body and each stored history pack are limited to 10 MB. The gateway reconstructs a temporary repository from distinct reachable packs on each project Git request. Measure cost with representative branch counts before increasing limits. A source-only branch with unrelated large ancestors may still exceed the pack limit.

Clean working copies follow pushes. If the shared draft has edits, commit them in Studio and pull before pushing. A changed file generation during an edit stops synchronisation. Copy outstanding local edits before reloading a conflicted file. CodeMirror sends Yjs updates over the Studio socket and falls back to versioned HTTP synchronisation. Saving code and undoing an edit are independent of the slide undo stack.

The API base is `/api/projects/<projectId>/workspace/`. Studio uses its normal authenticated session. Send `X-Vizzy-Workspace: 1` on writes and JSON bodies with the version returned by tree. A stale version returns 409.

| Method        | Path            | Purpose                                                                               |
| ------------- | --------------- | ------------------------------------------------------------------------------------- |
| GET / POST    | branches        | List source IDs, names and draft state or create from a clean version with name       |
| GET / PUT     | inputs          | List operator-defined names and project grants or change a grant as an administrator  |
| POST          | runtime/tasks   | Cancel or restart with run, controlVersion from runtime, and action cancel or restart |
| GET           | tree            | Current version, files, entries, commit and dirty state                               |
| GET           | files/<path>    | Source and Yjs snapshot                                                               |
| PUT           | files/<path>    | Replace or create using text and version                                              |
| POST          | files/<path>    | Merge base64 Yjs update and version                                                   |
| DELETE        | files/<path>    | Delete using version                                                                  |
| POST          | commits         | Commit the shared draft with message and version                                      |
| GET / PUT     | settings        | Read or replace branch SDK and schedules with their own version check                 |
| GET           | history         | Latest 50 commits                                                                     |
| POST          | builds          | Compile a clean source revision                                                       |
| POST          | review / freeze | Validate a stage and save a reviewed snapshot                                         |
| GET           | preview-walls   | List preview targets                                                                  |
| POST          | wall-preview    | Start or end a temporary wall preview                                                 |
| POST          | releases        | Pin stageCommit, artifact and version                                                 |
| POST / DELETE | token           | Issue or revoke Git access                                                            |
| GET / POST    | program / call  | Load client code or invoke a function for an authorized preview or bound wall         |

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

The harness uses a unique database, a local WebSocket simulator, two wall IDs and two worker processes. It compiles a synthetic telemetry fixture, checks task and release continuity, kills the child owner and waits for the real lease timeout. It checks the recovered feed, saved update counter and number of connections. The Linux section reports a skip on ineligible hosts. This exercise covers process loss on one host. A Mongo primary election, network partition and physical wall timing still need separate staging checks.

## Operational limits

- Each gateway stores source blobs, whole Git packs and compiled bundles under `workspaces/<projectId>/objects/<sha256>`. MongoDB holds the versioned head, collaboration data, scoped Git grants, release records and run checkpoints. Without S3, object bytes use MongoDB. Configure storage before authors begin. Copy and verify objects before switching storage modes. Back up the database and bucket together. There is no garbage collector for unreachable objects yet.
- The Git limits above apply to each revision. Workspaces allow 32 entries and 10 MB per object or full history pack. Large assets are pinned as immutable chunks of up to 256,000 bytes. Roll out all gateways before publishing new clients using asset() or assetChunks(). Large data belongs in media storage. Git rebuilds a temporary bare repository per operation. Gateway Git concurrency is bounded at six.
- Backend functions, services, tasks and compilation require the Linux sandbox described below. Calls can await promises. A single invocation has a five-second limit. Use checkpointed steps for longer work. Return JSON within 64,000 characters. Standard output is reserved for the runner protocol.
- Current deployments support gallery and signage playback. Live editor bindings and static thumbnails do not run project code. Keep project render URLs separate from the built-in wall path. Device and controller behaviour needs a real staging wall drill.

## Configuration migration

The MongoDB config collection keeps the existing project record for main. Named source branches start with no schedules. Presentation forks copy settings from the chosen source or pinned build. Legacy forks snapshot main settings on first access. Explicit links share settings with the source branch. Editors can manage schedules. SDK version 1 is fixed. Each build captures the settings and their revision. Pinning verifies the build hash again. A schedule change cannot alter a running or previously pinned release.

On first authorized workspace or Git access, Studio imports a valid legacy root `vizzy.json` once. For a clean repository it adds a removal commit. For a dirty draft it removes the file from the working tree and leaves the draft uncommitted. Previous history and pinned artifacts remain available. Unrecognized legacy content stays visible for manual review. Save the intended schedules and delete that file to unblock builds. Pull before pushing from existing clones. New Git trees containing the retired filename are rejected.

## Named read-only inputs

Provision the operator-owned configuration key `workspace-inputs.catalog` through the existing database configuration service. Its value is an array of up to four unique entries. For example, in trusted provisioning code using `@repo/db/config`:

```ts
await setConfigValue({
    key: 'workspace-inputs.catalog',
    value: [
        {
            name: 'ticker',
            url: 'wss://stream.example.org/events',
            subscribe: '{"channel":"samples"}'
        }
    ],
    updatedBy: operatorEmail
});
```

Use vetted WSS endpoints and restrict gateway egress accordingly. The gateway opens the connection. A project can neither supply destinations nor send arbitrary messages. An absent catalogue enables no inputs. An invalid one stops delivery without blocking schedule edits. A non-impersonating administrator with project edit access can enable or revoke a name under **Runtime → Tasks and feeds** or PUT `{"name":"ticker","enabled":true}` to `inputs`. Settings are project-wide and live across pins. An approval matches the configured endpoint and subscription. A changed binding needs a matching approval. Old provider-specific grants are ignored. Update any experimental guest code to parse its own data and republish it. No application source or immutable history is rewritten.

For each active project and approved input the gateway holding the MongoDB lease sends the optional subscription once per connection. The broker expires a pending handshake after 15 seconds. Following a disconnect it retries on the first active sample after 2, 4, 8, 16, 32 and then 60 seconds. An accepted JSON message resets the delay. Socket connection alone does not reset it. Backoff is local to the owning gateway. A new lease owner can reconnect immediately, using the most recent committed snapshot. A quiet open feed does not trigger reconnects. Check the snapshot timestamp against the expected provider cadence. Consumers read `event.feeds.ticker?.messages` newest first. The broker accepts JSON text up to 16 KiB and checkpoints up to 64 messages within a 24 KiB window per input. Sequence numbers describe local observation order. Applications must validate data, deduplicate domain events and tolerate gaps, stale samples and brief connection overlap during handover. There is no durable replay guarantee. Revocation stops future delivery at the next configuration check and retains existing checkpoints.

## Linux execution requirements

Use the [packaged supervisor](DEBIAN.md) on Ubuntu 26.04 LTS with rootless Podman. Studio communicates through the mounted supervisor socket. Keep the user service manager and Podman socket on the host.

### Alternative native Bubblewrap runner

Use a non-root Vizzy service account with a functioning systemd user manager, delegated cgroup v2 CPU, memory and process controls, and user namespaces enabled. The launcher expects Linux glibc with Debian-style library paths on x86-64 or arm64, Bun, /usr/bin/systemd-run and /usr/bin/bwrap with --disable-userns support. Tested on Ubuntu x86-64 under WSL with Bubblewrap 0.11.1 and Bun 1.4.5. The standard Vizzy Docker image lacks a systemd user manager. Do not run a privileged container or expose the host service manager to work around this. Use a dedicated Linux gateway for execution.

- Route builds, release pinning and function calls to eligible gateways. These HTTP operations execute locally. Ineligible gateways return 503 and can still serve source editing and already compiled browser code. They skip backend and task claims. There is no unsandboxed execution fallback.
- The compiler and guests get a fresh network namespace, a private PID namespace with read-only procfs, the Bun executable, the dynamic loader, selected shared libraries, null and random devices, and an 8 MiB temporary filesystem. No project directory, service credentials or host network access is provided. Source and results travel over bounded pipes. Persist state through checkpoints.
- Each child runs in its own systemd scope with 256 MiB memory, zero swap, 48 tasks and one CPU equivalent. The launcher checks controllers before starting the sandbox. Resource limits are per guest. Reserve capacity on the host for Vizzy. Bubblewrap shares the Linux kernel. Review the deployment boundary and kernel hardening before accepting untrusted tenants. Approved input subscriptions run outside the guest.
- These restrictions apply to server-side execution. Browser programs still use the separate iframe sandbox and content security policy. See [mixed slides](MIXED_SLIDES.md) for editor ordering and programmable backgrounds.

## Runtime activity

Open **Project → Runtime**. Published stages and bound walls show independent presentation revisions. Follow a Git link here or a pin in Stages to inspect the immutable release pack. The archived source viewer is read-only and limits individual file previews to 256,000 bytes. A missing pack cannot fall back to the live branch. Changing Git branches does not change a published stage.

The default stage selects the project service source. Review indicates how many walls remain pinned and which services remain paused. Project editors with publisher access can pause, resume or restart a service outside impersonation. Pause survives failover and publication under the same name. Restart preserves compatible checkpoints. A paused service does not revoke a feed. The confirmation records a requested change. Wait for the lease and generation to verify takeover. An on-demand service waits for a wall. Task cancellation has different semantics and discards the task checkpoint.

Current services and wall backends are queried independently of the recent activity list. The latest 50 leases show active ownership using the configured `VIZZY_NODE_ID`, expiry, queued command count, checkpoint duration, resumes and last failure. Supply distinct node labels to distinguish gateways. A missing label appears as an unnamed worker. A released task can still show its most recent checkpoint. The report omits private state, command contents and lease tokens.

The unindexed upload counts distinguish processing, waiting for a worker, active indexing, retry backoff and failed deep-zoom processing. These counts cover the project's eligible library uploads across branches. Inspect worker logs by upload ID for persistent retries. Runtime activity is a recent snapshot. It does not measure historical CPU, storage or end-to-end viewport latency.

## Repeatable checks

With a freshly built server, set `TEST_WORKSPACE_ONBOARDING=1` for the HTTP fixture to install the exact SDK served to an empty first clone, launch its Vite project and verify the project title and organisation at both `/` and `/wall` in Chromium. This requires access to the Vite package registry. The separate SDK playground check exercises the two controllers and simulated backend.

Use a disposable MongoDB replica set in `VIZZY_TEST_MONGO`. Build the Bun gateway first. Set `CHROMIUM_PATH` to run browser checks. On a host without sandbox support the tests verify refusal. Run them on an eligible Linux gateway to exercise actual compilation and execution. The HTTP fixture uses port 29339 and test-only Better Auth helpers. The [SeaweedFS test](SHARED_STORAGE.md#repeatable-test) repeats the Git and takeover checks against shared storage.

```sh
bun test --conditions=production apps/web/tests/unit/workspace.test.ts
bun --conditions=production apps/web/tools/workspace-smoke.ts
bun --conditions=production apps/web/tools/workspace-publication.ts
bun --conditions=production apps/web/tools/test-workspace-inputs.ts
bun --no-env-file --conditions=production apps/web/tools/workspace-http.ts
```

Run `bash tooling/testing/workspace-acceptance.sh` from the repository root with a local disposable replica set URI in `VIZZY_TEST_MONGO`, an eligible Linux runner and installed Chromium. The script builds the gateway, seeds disposable fixtures, starts two gateways on ports 29486 and 29487, exercises the installed SDK and runs the required Chromium cases. It fails on unavailable execution or skipped cases. Standard CI runs the portable Git, input and packaged SDK checks. The full Linux workflow is manually dispatched. SeaweedFS replication remains a separate fixture.

## Independent application acceptance

### Native Git project round trip

Use the same repository root for the SDK Vite plugin and Studio. Commit the local tooling, lockfile, tests and source together. Keep installed dependencies, private settings and large media outside Git. The complete tracked tree and reachable history must fit the limits above. Build tooling runs locally. Vizzy discovers the declared entry paths and uses its own compiler.

For an empty project, copy its Git URL from Studio before cloning would initialise starter code. Add it as a second remote and run `git push vizzy-dev HEAD:main`. Compare `git rev-parse HEAD` with `git ls-remote vizzy-dev refs/heads/main`. Pull Studio commits with `git pull --ff-only vizzy-dev main`. Reconcile any divergence before pushing. A project previously seeded from a filtered tree can have unrelated ancestry.

From the Vizzy repository root, set `VIZZY_TEST_MONGO` to a disposable loopback replica set and run

```sh
bun --no-env-file apps/web/tools/native-project.ts /path/to/project /path/to/another-project
```

The test uses a temporary database and loopback Git handler for each project. It pushes HEAD, compares the stored paths and cloned SHA, commits a file through the Studio draft API, then verifies a fast-forward pull and its parent. It leaves the supplied checkouts and configured remotes untouched. Use the browser contracts below to cover authentication, release and playback.

On a freshly seeded, isolated two-gateway harness, set `VIZZY_PORT_PATH` to the native project checkout with the desired commit at HEAD. Set `VIZZY_PORT_COMMAND` and `VIZZY_PORT_EXPECT` to JSON for a controller action and the expected change in public state. Run `bun run test:e2e --project=chromium workspace-application.spec.ts`. Reseed before each application. This optional contract expects a canvas screen, controller buttons and a backend. It pushes through a temporary Git origin, checks SHA identity, renders both entry points, publishes, launches from Gallery, opens enrolled wall and phone browser contexts, and tests command replay and payload conflict. It does not modify the application's remote configuration or contact an external provider.

For applications whose backend forwards a monotonically increasing service counter, set `VIZZY_PORT_PREVIEW_COUNTER` to its public field name, for example `observed`. The rehearsal starts a continuous draft before wall launch, checks that the field advances with no draft service checkpoint, then stops the draft and continues with Gallery. This optional check uses the configured service inputs. See [Live Code and visual editing](STUDIO_LIVE.md) for replay, ownership, Portal grants and switching deadlines.

### Comparing an independent application

Start the original from a clean revision of its own repository. Capture its screen and controller routes in Chromium with a 1920 × 1080 viewport per tile and 420 × 850 for the phone. Record any provider errors, the selected scene and whether remote imagery finished loading. Compare the same zero-based coordinates, wall dimensions and controls in the published application. Keep provider data, reference screenshots and app-specific assertions in the application repository or a separate report.

- `VIZZY_PORT_GRID` is a comma-separated list of columns, rows, then one or more column and row pairs. For example, `3,2,1,0,0,0,2,0,0,1,1,1,2,1` opens the top middle panel first, then all remaining panels. The default is `16,4,0,0`. Select a first screen that changes visibly on both actions.
- `VIZZY_PORT_BUTTON` optionally identifies a second command by its accessible button name. Choose a command that reverses or replaces the expected state. The test holds the first screen offline during the click, restores connectivity and waits for its canvas to change. Check the initial and changed JPEGs in the Playwright output directory. A changed canvas alone does not establish visual equivalence.
- `TEST_WORKSPACE_ELECTION=1` deliberately steps down a primary. Only use the dedicated disposable replica set named `vizzyCompare` with loopback ports 29479–29481 and no other workloads. The test checks membership before stepping down, waits for a different primary, reads the same state and checks that command replay leaves one receipt.
- The test changes fixture visibility and stage dimensions. Use a fresh disposable fixture per run. Both gateways must be reachable before release review. Review requires peer edit confirmation and can briefly return 409 during discovery or after losing a gateway. Never skip this check to publish.

### Live service rehearsal

On the same Linux test host, use `bash tooling/testing/workspace-acceptance.sh --application` for a native Git project with a persistent service. The application mode builds two gateways, seeds a new disposable project and runs the external application test instead of the standard fixture suite. Set the checkout, command and expected state as above. The checkout must be readable by Linux Git. The test pushes a copy of HEAD to the temporary project, leaving the original checkout and its remotes alone.

The Workspace acceptance workflow runs this mode on every pull request with `bash tooling/testing/application-rehearsal.sh`. It commits the fixture application in `tooling/testing/application` (a canvas screen, a controller with _Reset_, a backend and the `Ticker` service) to a temporary repository, serves a loopback TLS feed named `ticker`, and trusts only that feed's one-day certificate. It covers the service, feed, preview-counter, retried-command, button and suspension paths on a 2 × 1 grid. The background, election and restored paths need a WebGPU application, the `vizzyCompare` replica set or a restored archive, and still run only by hand.

| Environment variable | Purpose                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VIZZY_PORT_SERVICE` | Discovered service name. Enables always-running mode, warm standby and the process suspension test.                                                                                       |
| `VIZZY_PORT_COUNTER` | Increasing numeric field exposed in both service and wall public state. Defaults to `count`.                                                                                              |
| `VIZZY_PORT_CATALOG` | Optional JSON array of approved operator inputs for this disposable database. Each entry contains `name`, a public `wss` URL in `url` and an optional subscription string in `subscribe`. |
| `VIZZY_PORT_INPUTS`  | Comma-separated names to grant through Studio. Use active streams that can deliver fresh data within 20 seconds.                                                                          |
| `VIZZY_PORT_GRID`    | Grid dimensions followed by column and row pairs. Choose at least two visible tiles so the test can exercise both gateways.                                                               |

This opt-in run contacts the configured providers. Use a disposable object storage bucket if S3 is enabled. The shell removes the test database and local files. The operator owns cleanup of external storage.

The test confirms ingestion before Gallery launch, delivery to late panels, controller retry handling and a change of owner while one test gateway is suspended for four seconds. It checks for fresh samples on inputs previously held by that gateway. Browser observations come from the wall WebSocket. The recorded takeover time ends when the replacement commits its first checkpoint. Provider reconnects and panel convergence may take longer.

A second Git commit in the temporary clone has identical files and a distinct SHA. The test publishes it with the wall pinned to the first release, then restores the first publication and checks that the Git tip stays ahead. Finally it unloads the wall, waits for the wall lease to expire and checks that the service counter keeps increasing. This exercise covers source selection. Test incompatible contracts separately.

### Recovery evidence and boundaries

Run `apps/web/tools/workspace-smoke.ts` on Linux and the SeaweedFS fixture described in [Shared storage](SHARED_STORAGE.md). The restore check saves one immutable head, its Git pack and referenced source objects, advances the original branch, then reads the earlier commit and history from separate MongoDB collections without access to the original object store. For paired MongoDB and object storage checks, also run the [offline archive fixture](SHARED_STORAGE.md#restoring-a-programmable-project-in-a-disposable-fixture). Neither test verifies full installation playback after restore.

For a rolling change, run the previous and candidate gateway against the same disposable replica set, push to the previous gateway and publish on the candidate. Stop the previous process and verify the candidate can still read the source and eventually review the same SHA. Record the duration of blocked reviews separately from read availability. For execution ownership run the Linux continuity check with `--crash`. A local process loss, a browser going offline and an election on one machine cannot establish network partition tolerance, multi-host throughput or synchronized physical display timing.

### External background acceptance

The release review previews the project controller. A live slide requests its own controller by slide ID, falling back to the project controller if necessary. The audit records the resolved implementation. The background fixture below expects this fallback.

For a project with a canvas slide, controller and backend, set `VIZZY_PORT_PATH` to a clean native project checkout. In the disposable two-gateway environment described above, set `VIZZY_PORT_GRID=1,1,0,0` and supply `VIZZY_PORT_BACKGROUND` as JSON. For example:

```json
{
    "name": "Tour",
    "files": { "library/model": "/absolute/path/model.bin" },
    "cues": ["overview", "detail"],
    "ready": ["canvas[data-stop='0']", "canvas[data-stop='1']"]
}
```

Run `bun run test:e2e --project=chromium workspace-application.spec.ts`. This optional test uses independent Edge processes on Windows and software WebGPU on Linux. Use a hardware-capable browser to verify actual pixels if the software compositor only supplies blank frames. Select panels with visible content at the first and last stop. The test checks the 1920 × 1080 viewport and image variation on those panels. Selected screens alternate between the gateways. It uploads project data through Studio, sets the branch bindings via the workspace API and supplies the ordered slide placements through a disposable fixture. It reviews and publishes through Studio, loads the release via Gallery, navigates with the controller engine and checks that the wall canvas survives. Use distinct filenames and provide one readiness selector per cue to check application state. Wait for both the requested pose and the end of geometry streaming. A matching camera position alone can still show coarse geometry.

Stop all writers, archive Mongo and object storage, restore to empty destinations and restart the gateways with the restored settings. Retain the fixture manifest and session files. Repeat with `VIZZY_PORT_RESTORED=1` to require an existing matching Git tip and launch the existing published commit without uploading or publishing.

## Ownership and readiness

A service with a current lease can still be starting. Running requires a successful checkpoint within five seconds for the current release and generation. Check pause, demand mode and retry status first. A recent standby acknowledgement identifies the worker and sequence that it cached. Acknowledgements expire after three seconds and may differ briefly between gateways. Compare the sequence with the owner before treating a standby as current. Only a fenced MongoDB claim authorises work after takeover.

Expand the service or wall backend history to see one-minute buckets for the last hour. The checkpoint update records writes, failures, elapsed time from claim to checkpoint, peak backlog and the latest generation. Missing minutes mean no recorded checkpoint. Free slots are the latest advertised capacity and may already have been claimed. These readings do not measure CPU usage or visible frame timing.

Run the normal Linux acceptance script with `VIZZY_COLD_CYCLES=10` to repeat worker replacement. The default is one cycle and the maximum is 50. Compare the elapsed milliseconds for membership, capacity, claim and successful checkpoint in each `Cold recovery` line. These are observed milestones on one host. Record machine load and repeat on independent hosts before setting service targets.

## Reviewing a publication

Check the current and proposed code and settings revisions, task list, service changes, pauses and incompatible state before confirming. A bound task can continue on an older revision while a qualifying wall remains bound. Publishing or withdrawing a stage does not move those walls. Changing the default stage changes the project-wide service source. The comparison reflects a snapshot. A conflicting stage change requires a fresh review.

The isolated Linux browser suite also checks that a project owner on a second gateway can edit, reload and commit a draft, then another actor can build and test that commit. It compares the diagnostic panel and a narrow Runtime view against Chromium baselines. A staff pilot on a real project remains a separate acceptance step.
