# Project runtime and revision history

## Implementation status

The Runtime tab now reads stage publications and bound walls separately from recent activity. Stages and Runtime link to archived Git packs. Code review shows service impact and persistent pauses. Stage writes guard against competing publication and default-stage changes. Publisher checks cover unpublishing, switching the default and controlling services. The [operator guide](WORKSPACE_STAGING.md) describes pause, resume and restart.

Publication reviews compare Git and settings revisions, service changes, pauses, checkpoint compatibility, schedules and the wall bindings that retain their pins. Switching the default changes service authority. Scheduled tasks remain attached to their published or eligible bound release. The Runtime tab includes a rolling hour of checkpoint measurements and recent standby cache acknowledgements. A service control response confirms a durable request. Verify the resulting generation and a fresh successful checkpoint after refresh.

Project Info shows the default publication, Git revision, running service count and bound wall count for users with Runtime access. Runtime identifies the selected source branch and pending edits separately from published revisions. Both views check the presentation seal against its release record and flag unavailable revisions, missing releases and build mismatches. A present, unsealed revision without a release is labelled Canvas only. These checks cover database records. Use the restore drill to check the underlying objects.

## Start with the publication decision

A project can have a Git branch with new changes, an older published presentation, and walls still showing earlier releases. Studio should answer three questions everywhere a user can publish.

1. What code and presentation will the next launch use?
2. Which service code will run across the project, including for older walls?
3. What data, wall bindings and source history will remain in place?

Keep the existing project navigation. Add **Runtime** next to **Code**. Keep publication and restoration in **Stages**. Show a compact summary on the project overview only when there is a publication, executable code or runtime activity. Keep operational details off the wall.

## Screen design

The following values illustrate the design.

```text
Stages     Code     Runtime     Assets     Audits

Runtime                                          Updated 4 seconds ago   Refresh
Project services supplied by Main · revision 83ba21       View release
Git main @ a3617bc     Build d91a03f     Settings 8       View pinned source
Branch tip 72ac412 differs from published source           Compare

Service       Desired     Observed       Owner       Checkpoint      Actions
Stream        Always      Running        gateway-b   0.4 s ago       Details …
Enrichment    On demand   Waiting for wall           Last saved 9m   Details …

Wall          Stage       Revision       Source      Backend
North         Main        83ba21         a3617bc     Running
Signage       Lobby       61c249         4dda143     Running · older release

Inputs     Tasks     Recent activity     Guest console
```

- **Runtime** is project-wide. Link each wall to its exact presentation revision, including when its stage has since been unpublished. Separate binding from connected screen count. Show the last successful checkpoint, elapsed time, generation, pending commands, failures and recoveries. Label missing owner identity as unknown. An expired lease with cached state is not proof of a live owner.
- **Stages** shows the stage default and publication independently. For each presentation revision, show its parent, source branch including main, immutable source SHA and build if pinned. An unpinned row can show a proposed source only. Label rows used by walls. Provide distinct actions for editing the branch and viewing the pinned source. Use existing release review for publish and restore.
- **Code** retains the editor, Git clone information, source branches, build and debug actions. Show the selected branch tip and uncommitted changes separately. List the releases referencing each Git revision. Use a read-only source viewer backed by the retained release pack for historical links. Never silently redirect an unavailable historical source to a newer branch tip. Keep service modes, contract versions and schedules here as next-release settings. Link out to Runtime for current operations.
- **Inputs** shows grants, last sample time and connection status separately. Moving grant controls to Runtime should retain the existing administrator-only API and an obvious link from Code. Revoking an input can affect several services. Show that impact before saving.
- **Recent activity** shows transitions such as ownership changes, failure, recovery and control acknowledgement. Keep guest output in its own tab. The current guest journal is limited to 32 entries for up to an hour. Preserve the separate Audits permission boundary.

## Data model and existing implementation

| Question                            | Existing source                                                                                                   | Proposed treatment                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which presentation is published?    | Project stage publishedCommitId and defaultStageId                                                                | Read these authoritative pointers on each refresh. Never infer publication from the latest release date.                                                       |
| What is being edited?               | MongoDB presentation parentId and workspaceBranch, workspace heads and refs                                       | Preserve both histories. The branch link selects an editable Git ref. Missing branch key means main.                                                           |
| What shipped?                       | Immutable workspace release keyed by presentation commit, with source, artifact, pack, configVersion and services | This is the join between histories. One Git commit can appear in several releases. Never create a synthetic Git merge for a presentation edit.                 |
| What is running?                    | Gallery and signage wall bindings, servicePlan, workspace runs                                                    | Join desired execution to observed leases. Include missing expected runs and older bound revisions even outside the latest 50 rows.                            |
| What changed?                       | Release review, compareRevision, Git objects, settings version                                                    | Compare source, settings, presentation and build separately. Unequal hashes alone mean different. Use actual ancestry before saying ahead, behind or diverged. |
| Which source supplied a checkpoint? | Service run release, source, generation and sequence                                                              | Distinguish the checkpoint's source from intended publication while switching and recovering. Display stale data explicitly.                                   |

Extend the existing project-scoped GET runtime response with a summary, current services, walls and permitted actions. Preserve recent diagnostics and media status. Use projected, batched reads with shared release metadata for Stages and Code. Avoid loading builds or walking Git history on each refresh. Use the existing five-second query while visible. Fetch logs, comparisons and history on demand. No extra broker, transport, deployment table or per-project configuration file is needed.

Add a read-only release source endpoint scoped to the project and presentation commit. Resolve the stored release and its original Git pack on the server. Enforce existing path and preview size limits. Never accept arbitrary object keys. Handle missing legacy packs and editor-only releases explicitly.

## Publication impact and concurrency

The current slide check in [releaseChecks.ts](../apps/web/src/lib/releaseChecks.ts) recognises slide programs and programmable layers. A standalone application or service can exist without those markers. [Stages](../apps/web/src/routes/_auth/quarry/projects/$projectId/commits.tsx) also offers ordinary publication in that situation. [Publication](../apps/web/src/server/projects.ts) can consequently select an unpinned revision with no service build.

Use one server-side impact calculation for review, ordinary publication, restore, unpublish and default-stage changes. Retain quick publication for plain presentations. When executable entries exist or a change would remove a live deployment, show a choice between reviewing a code release and explicitly publishing a presentation alone where valid. Never publish dirty source automatically. Block presentation-only publication when slide dependencies require code.

Show a before/after summary for the stage and project service authority. List service starts, stops, contract changes, schedule changes, pinned walls and incompatible consumers. A non-default stage can change its own future launches without replacing project services. A default switch to an unpublished stage can stop all services. Restoring a release leaves Git refs and wall bindings in place. It does not restore historical data. A contract change can discard the previous checkpoint on the first successful write. Require a specific acknowledgement for this risk.

Recheck expected publication, default stage, relevant revision and settings at mutation time. For a default switch compare both stages' published pointers. Update only intended fields or guard whole-array stage writes with a version check. The guarded replaceStages compares the prior snapshot and matches the raw stages and default ID in its write. An in-process queue cannot serialize two gateways. On conflict return a refreshed preview and require a new decision. Keep publish operations retryable.

## Permissions and service controls

Proposed policy uses existing roles. These changes need explicit agreement because they narrow some current paths.

| Action                                                                                       | Proposed access                                                                        |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Runtime summary, logs, pinned source and comparisons                                         | Project edit access, matching the workspace API                                        |
| Configure future service settings                                                            | Project edit access, effective only at publication                                     |
| Publish, restore, unpublish, change service authority, restart, pause, resume, task controls | Project edit access plus existing publisher authority, fresh session, no impersonation |
| Grant or revoke an external input                                                            | Administrator outside impersonation                                                    |
| Read project audit history                                                                   | Existing administrator or operator rule                                                |

The publish handler checks publisher authority for both publication and withdrawal. Default stage selection requires publisher authority and project edit access. Align server handlers and UI together. Derive capabilities on the server. Keep the existing custom-render and signage flows in the regression suite.

Add a project-scoped service control endpoint. Carry the expected publication, service name, control version and idempotency key. Store desired pause state on the service run, creating a control record even if no worker has claimed it. Atomically fence the old attempt, preserve the checkpoint and record an audit event. Recheck the control version on claims and writes. Return pending until the scheduler confirms the result. Repeating a request must not restart a second time.

Recommended semantics are persistent pause across failover and republication under the same service name, explicit resume, and restart from the last compatible checkpoint. Show active pauses in release review. Pausing a reducer does not automatically revoke a project feed or stop other consumers. Do not add a destructive reset action here.

The existing leases cannot prove that an upstream socket is connected or that a standby is ready. Emit bounded connection transitions and standby acknowledgements with expiry before displaying those claims. Show configured capacity and measured execution duration now. Defer per-guest CPU and memory figures until the supervisor exposes trustworthy measurements. Never send private state, raw feed payloads, provider URLs or credentials to the page.

## Implementation and acceptance order

1. Build the shared read model, historical source lookup and access tests. Include editor-only presentations, missing pins, settings-only changes, two releases from one SHA, deleted refs and a project with more than 50 historical runs.
2. Add the Runtime tab and cross-links in Stages and Code. Verify screenshots at desktop and narrow widths, including empty, waiting, stale, recovering and unavailable states.
3. Apply the shared release impact review and permission rules to every publication path. Race a default switch, a publisher and an editor on separate gateways. Verify conflicts, retries and audit records.
4. Add durable pause, resume and restart with transition reporting. Extend the two-gateway application rehearsal with an older pinned wall, a paused owner failure, republish, rollback and duplicate control requests. Verify that only the intended service changes and that no diagnostic UI appears on a wall.
