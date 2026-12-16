# Live Code and visual editing

Open **Code**, select a stage and slide, and use **Show in presentation** to open the visual editor in another tab. The default follows a live slide on the selected source branch when one exists. The selector can inspect another slide. The wall button uses the same binding and permission checks as the visual editor. If several walls follow the same slide, select the wall to disconnect. Disconnect the live wall before leaving if you want it to stop immediately.

Code saves a shared draft. Other users see names and relative Yjs selections on the same document. Cursor positions are transient. Small updates use the authenticated bus with HTTP fallback for large payloads. Reopening or reconnecting reconciles with the stored document. A conflicting replacement of a file can still require manual reconciliation.

After a short pause the server builds the branch draft, sharing a fenced build across tabs and gateways. The last successful build remains available on compiler errors. If the preview compiler is unavailable, editing continues. Retry once the gateway has an execution supervisor. A draft does not create a Git commit, advance the presentation history or repin a Gallery release. Commit and explicitly pin a revision for publication. A live binding uses the mutable presentation head's source branch. A separately pinned review takes precedence.

## Preview surfaces

| File                        | Code                                                         | Presentation                                |
| --------------------------- | ------------------------------------------------------------ | ------------------------------------------- |
| elements/Clock.tsx          | Component viewport                                           | Placed layer with saved parameters          |
| project/screen.tsx          | Selected physical tile at its native CSS size, scaled to fit | Full project renderer                       |
| slides/Ocean/screen.tsx     | Selected tile with slide context                             | Programmable background under visual layers |
| project/controller.tsx      | Responsive controller viewport                               | Project controls                            |
| slides/Ocean/controller.tsx | Responsive controller viewport                               | Slide controls with project fallback        |

Tile numbers start at one in Studio and zero in the SDK. The Code preview isolates the entry. Use the visual editor for overlays and placement. Konva stills are reduced snapshots, not a guarantee of identical canvas, DOM or GPU rendering. A continuous background can use onSlideChange and cue parameters. Changing its code replaces its JavaScript instance.

A gateway waits for its connected screens and controllers to prepare their matching frames. The compiler gateway collects one acknowledgement per connected gateway and announces a shared activation time 320 ms ahead. A 4.2 s fallback prevents a lost acknowledgement or departed coordinator from blocking healthy frames indefinitely. A late frame switches when ready. This is best effort. Initial render errors can leave individual screens on the previous version. Reconnects fetch the latest successful version. Browser refresh intervals and physical scanout are independent.

## Server tests and custom controllers

Use **Test & release** for a draft or **Preview & release** for a committed revision. Server tests are explicit one-shot invocations in a fresh guest with supplied inputs. For a service or backend, **Load last test state** copies the last output into the sample. Review the input before running again. The tab keeps one checkpoint per branch and path until forgotten or closed. Scheduled tasks, live feed ownership, persistent writes and production command queues are outside this preview.

The trusted controller host supplies the device identity or renewable Portal grant. The iframe receives a scoped message port. Program requests validate the bound project, commit, wall, grant expiry, controller entry and binding revision. In a release, dispatch(input, key) enqueues an application command and returns a queue acknowledgement. Use a stable key for retries and observe public state for completion. This does not navigate Vizzy. Draft previews reject dispatch and have no running public backend.

### Proposed SDK additions

- Expose a read-only controller snapshot with the permitted slide list, active slide, navigation sequence, clock anchor, connection status and allowed actions. Refresh on grant renewal and binding change.
- Provide typed previous, next and go-to requests through the parent. Include a request ID, expected binding revision and navigation sequence. Reuse the existing controller authorization and audit path for every action. Return a denial or an acknowledgement identifying the applied sequence. Leave launch, rebinding and administration outside project code.
- Give the SDK playground and Studio the same in-memory controller adapter with simulated grants, command receipts and slide events. Keep live inputs and bearer tokens out of that adapter.

## Verification

The disposable workspace acceptance harness includes workspace-live (two gateways, two users, two wall tiles, syntax failure and delayed readiness) and workspace-views (project and slide renderers and both controller scopes). Physical wall synchronization still needs an on-site check.
