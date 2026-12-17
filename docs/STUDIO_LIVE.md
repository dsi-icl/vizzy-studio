# Live Code and visual editing

Open **Code**, select a stage and slide, and use **Show in presentation** to open the visual editor in another tab. The default follows a live slide on the selected source branch when one exists. The selector can inspect another slide. The wall button uses the same binding and permission checks as the visual editor. If several walls follow the same slide, select the wall to disconnect. Disconnect the live wall before leaving if you want it to stop immediately.

Code saves a shared draft. Other users see names and relative Yjs selections on the same document. Cursor positions are transient. Small updates use the authenticated bus with HTTP fallback for large payloads. Reopening or reconnecting reconciles with the stored document.

After a short pause the server builds the branch draft, sharing a fenced build across tabs and gateways. The last successful build remains available on compiler errors. If the preview compiler is unavailable, editing continues. Retry once the gateway has an execution supervisor. A draft does not create a Git commit, advance the presentation history or repin a Gallery release. Commit and explicitly pin a revision for publication. A live binding uses the mutable presentation head's source branch. A separately pinned review takes precedence.

## What happens when someone pushes from Git?

**Saved draft** means Studio holds the shared changes. Git can only advance a clean branch. When a Studio save wins the race, the push fails even if it changes a different file. Commit the shared draft in Studio, then fetch, integrate that commit locally and retry the push. Force pushes cannot bypass this check.

When a push wins, Studio notifies editors on that source branch through the gateways. Reconnection and periodic reads catch missed messages. Code refreshes the tree and preview. A live wall following the draft may receive a new build. Published releases and the presentation history keep their existing pins.

| What happened                                        | What to do                                                                                                        |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A clean open file changed                            | Studio reloads it. Choose **View changes** to compare with the previous text or download that copy.               |
| The file disappeared or grew beyond the editor limit | Studio closes the clean file. Check the explorer for a renamed file. Large files need a local Git checkout.       |
| The browser still had unsent edits                   | Autosave pauses for that tab. Choose **Resolve conflict** and compare both versions against the last synced text. |
| Another editor saved while you were reviewing        | Choose **Review latest**. Check the new shared file and your proposed result before saving again.                 |
| Git reports that the branch advanced                 | Refresh the branch and check the latest draft and Git history before retrying.                                    |

For a conflict, **Download my edits** first if you need a backup. Unsent text and your proposed result live only in this tab. Closing the comparison keeps them available. Leaving the page or losing the browser tab can lose them. Other collaborators cannot see those edits until you save.

Edit **Combined result** to include both changes. **Copy my version into result** replaces the proposed text with your copy. Compare the result against the shared file before saving. **Save shared draft** updates the whole file for everyone and resumes collaboration. A deleted file can be restored at its original path. **Discard my edits** only discards this tab's changes. If the incoming file is too large, download your edits and reconcile locally.

Each save checks the exact branch version shown in the comparison. Only one resolution of a given version can succeed. Even changes in other files may require another review. Normal simultaneous typing on the same Yjs document continues to merge automatically. Git replacements and Studio commits can reset that document's item history, so Studio never blindly replays pending edits onto an incompatible document.

**History** shows the most recent Git push recorded for this branch. Attribution identifies the Vizzy account that issued the Git credential, which can differ from the commit author. Earlier pushes made before this feature have no recorded account here. Never share a Git credential.

## Preview surfaces

| File                        | Code                                                         | Presentation                                |
| --------------------------- | ------------------------------------------------------------ | ------------------------------------------- |
| elements/Clock.tsx          | Component viewport                                           | Placed layer with saved parameters          |
| project/screen.tsx          | Selected physical tile at its native CSS size, scaled to fit | Full project renderer                       |
| slides/Ocean/screen.tsx     | Selected tile with slide context                             | Programmable background under visual layers |
| project/controller.tsx      | Responsive controller viewport                               | Project controls                            |
| slides/Ocean/controller.tsx | Responsive controller viewport                               | Slide controls with project fallback        |

While bound, the visual editor renders the active slide background or project application once per visible screen using that screen’s coordinates and dimensions. The editor follows wall activation without delaying it. Changing the current slide’s program, cue or parameters refreshes its live walls. Undo and redo follow the same path. Published presentations keep their released version.

When disconnected, programmed slide backgrounds use still previews. Tile numbers start at one in Studio and zero in the SDK. The Code preview isolates the entry. Use the visual editor for overlays and placement. Konva stills are reduced snapshots, not a guarantee of identical canvas, DOM or GPU rendering. A continuous background can use onSlideChange and cue parameters. Changing its code replaces its JavaScript instance.

## Switching a live wall

A new build loads in a hidden frame while the previous frame stays visible. The host waits for an asynchronous entry point to return and mount its content, then waits two animation frames. During synchronous setup an application can call `waitUntilReady(firstUsefulFrame)` with a promise. Wait for a usable first image and stream optional detail afterward. A rejected or never-settling promise may leave that tile on the old version until a successful rebuild or reconnect.

Each wall has its own round. Its gateways report once their local participants are ready. When everyone answers, the coordinator requests a switch 320 ms ahead. Every participant already has a fallback timestamp, 4.2 seconds after the build announcement. Whichever timestamp is earlier wins. A lost acknowledgement, slow tile or departed coordinator cannot hold the other prepared frames indefinitely. Late frames switch as soon as they are ready. A temporary seam is possible. Studio shows gateway counts, which do not measure physical scanout. No overlay is added to the presentation.

The existing bus carries binary readiness replies (17 bytes) and binary incremental Yjs edits with a small JSON header. Large edits fall back to HTTP. Installation, progress, presence, public state and cluster control messages still use JSON. The iframe uses a private MessagePort. Animations should derive frames locally from shared timestamps.

## Transparent elements and screen visibility

Programmable elements run in transparent sandboxed iframes. Leave the root background unset and clear canvas pixels with alpha to show the layers underneath. A component can still paint an opaque background. The frame clips drawing at the element boundary.

The wall keeps the scene and movement stream on every screen. Each screen independently mounts elements and images using the current rotated, scaled bounds with filter padding, the latest drag target and a short movement forecast. Forecasts can start loading early but cannot hide visible content. The warm margin is 22% of the longer screen dimension. A distant layer suspends for 2.5 seconds before eviction. Sudden jumps or slow assets can still expose a cold load.

`onVisibilityChange` supplies the phase, screen rectangle in wall pixels and component pose. It also fires when geometry changes. Use `onPresentationFrame` for shared-clock animation. During suspension Vizzy pauses SDK frame callbacks, holds public updates and delivers the latest snapshot on return. Applications own their custom timers, GPU loops and worker cleanup. After eviction the iframe starts afresh. Derive animation from presentation time and current public state. Keep durable state in the backend.

Full-screen apps and slide backgrounds stay mounted across all relevant tiles. Maps keep their viewport crop logic. Video playback stays anchored even off screen. External web embeds retain their existing lifecycle. This optimization reduces local work while preserving the complete wall bus stream during live edits.

## Testing server code

**Test & release** and **Preview & release** support one-shot invocations. **Load last test state** copies a previous result into the sample. Use this path to test a task explicitly.

Binding a live wall starts an isolated preview for a project with a server entry unless a session is already running. It uses empty recorded inputs and renews while a matching wall is bound, including while waiting for capacity. Visual layers appear over the project application. A slide with its own programmed background uses that program instead.

### Test a controller without a wall

To try a button like **Vote**, open the controller in Code and choose **Test server code → Start server test**. Leave the default selected. Try the button in the preview. You need publishing access to start or stop a test. A live wall already starts a test automatically.

Choose a different data source only if your code needs it.

- **Test without external data** runs your draft services without connecting to providers. Expand **Use sample data (optional)** to simulate a feed with a fixed JSON snapshot.
- **Read results from published services** appears when your project defines services. It skips the draft services and reads public results from published services with matching names and contract versions. Studio lists missing or incompatible services.
- **Use live data sources** runs your draft services with the project's approved feeds. This requires the **Approve project inputs** permission.

Keep the starting tab open. It renews the test every 12 seconds. After 45 seconds without renewal the test expires. **Stop server test** ends the shared test immediately. **Reset test data** clears records, command receipts and checkpoints for everyone on this branch.

For example, the sample data field accepts `{"price":{"updated":1,"messages":[{"sequence":1,"data":42}]}}`. It repeats the same snapshot, so use sequence numbers to detect new messages.

One project and source branch share a session across tabs and gateways. One eligible worker owns its MongoDB lease. Each draft service runs once per session when enabled. The Studio preview shares one virtual wall. Each live wall gets separate backend state. Elements, backgrounds, full pages and controllers consume the same backend on their wall. Project-scoped preview records are shared within the session. Scheduled tasks remain off. The production service, task schedule and records remain independent.

The runtime checks for sessions about every two seconds and attempts ticks every 400 ms. A replacement owner resumes the last fenced checkpoint after lease expiry. Save durable test state in returned values or preview storage. Guest globals can disappear. Changing server code replaces affected guests and tests the candidate against the checkpoint before activating it. If it throws, the previous successful artifact and checkpoint remain available. Reset if the state schema changed incompatibly. See [execution capacity](PERSISTENT_SERVICES.md#execution-capacity) for configurable process limits and delegation. A full pool can delay activation. Preview storage is limited to 256 records and a 640,000-byte combined checkpoint. Per-invocation size limits still apply.

Live edits rebuild the draft on Vizzy. The local Vite server uses HMR independently. Gallery and signage execute prebuilt artifacts pinned to published commits. A running draft neither changes that selection nor starts a production task.

## Controllers and Portal

Use `presentation.snapshot()` for available slides, active ID, sequence and `canNavigate`. In a controller, use `next()`, `previous()` or `goTo(id)` on `presentation`. A receipt identifies the requested slide. Observe `presentation.onChange` for the actual transition. Studio and the Vite playground simulate navigation. On a live-edit wall Studio owns navigation. A slide controller takes precedence over the project fallback.

Use `dispatch(input, key)` for application commands. A receipt means queued. Observe public state for completion. A continuous draft has a separate command queue. One-shot previews have no queue.

External controllers continue to use the Portal HTTP API. The trusted host keeps device credentials and renewable grants outside the project iframe. Portal bind and Gallery controller navigation share a server check for the wall, current project, commit, binding revision and slide. Portal handles its own grant validation, audit and renewal. The SDK exposes image zoom through the existing Portal operation when the active controller has a grant. The SDK does not expose arbitrary HTTP access, wall rebinding or administration.

## Verification

The disposable acceptance harness covers delayed readiness past the deadline, failed builds, controller and renderer scopes, two-gateway replay, lease loss, keyed command retries, state recovery and reset. See [workspace staging](WORKSPACE_STAGING.md) for external application checks. Physical synchronization and scanout still require on-site testing.
