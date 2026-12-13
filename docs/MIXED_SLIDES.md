# Mixing designed and programmable slides

**Phase 10 proposal · awaiting design review.** The [staging guide](WORKSPACE_STAGING.md) describes the shipped workflow. [Open limitations](PRESENTATION_LIMITATIONS.md) tracks the gaps.

## One running order per stage

Studio owns the ordered list of slide instances. The workspace supplies reusable entries. Adding a source file makes it available to authors. It never inserts a slide, changes a running order or launches a task. A project can use the same workspace for a 64-screen wall and a signage stage with different slide selections.

| Position | Studio title  | Full-stage program | Editor layers                      |
| -------- | ------------- | ------------------ | ---------------------------------- |
| 1        | Welcome       | None               | Image, title and the Clock element |
| 2        | Live activity | Globe              | Legend and event branding          |
| 3        | Discussion    | None               | Video and captions                 |
| 4        | Closing view  | Globe              | Closing message                    |

Slides 2 and 4 have different slide IDs, overlays and local view state. Both resolve to the same compiled Globe program in a release. A correction to the shared source affects both on the next release. Removing slide 2 leaves the source and slide 4 intact.

## Authoring interactions

- **Add slide → Blank** creates a normal designer slide. **Add slide → From Code** lists discovered slide screens. Choosing Globe creates one slide after the current one. Creating a new entry from this picker scaffolds the screen file and prompts for placement once the write succeeds.
- **Slide settings → Background** lets an author attach, replace or remove the program on an existing slide without disturbing its ID or layers. The background fills the stage, follows layout changes and cannot be dragged, cropped or reordered. The layer panel shows a distinct background row with **Open source** and **Preview**.
- **Insert element** adds a movable, resizable program anywhere in the layer stack. Multiple independent instances are allowed. Authors who want a draggable visualization use an element.
- **Duplicate** copies the reference and overlays into a new slide instance. **Rename slide** changes only its title. **Delete slide** removes only the placement. Show reverse references across stages before renaming or deleting a source entry.
- **Preview stage** renders a particular canvas snapshot and build together, including controller selection. Show the source revision and stale-build indicator. Preview cannot acquire production leases, dispatch live commands or start schedules. Show unavailable data explicitly.
- **Code** groups screens with their controllers and shows where each is used. Unplaced screens remain available. Project overlays, backend processes and schedules appear separately in the release review because they can affect a stage without a slide placement.

## Data and runtime contract

Keep the existing slide ID, title, order and layers. Add one optional typed field on the slide, for example `program: { kind: "slide", name: "Globe" }`. Absence means an ordinary canvas. Resolve by entry kind and logical name from workspace discovery, never by array position, display title or a branch URL. No author-maintained manifest. Keep existing `vizzy:element/Clock` references for movable layers.

Store the optional binding in the stage’s collaborative slide index keyed by slide ID. Apply changes as explicit attach, replace or detach operations with the expected prior binding. An older client omitting the field must preserve it. Reject concurrent replacements with a visible conflict. Preserve the field through metadata writes, hydration, checkpoints, copy, branch and immutable snapshots. Deletion wins over a delayed attach. Keep canvas history separate until there is an explicit undo design for slide-level commands.

Project a single full-stage surface below the layer stack. Render the existing project screen overlay in its separate role. Resolve the active slide’s controller by binding name, then the project controller, then the standard controls. An element never selects the slide controller. Expose the slide instance ID to the SDK and use it to distinguish local state on repeat placements. Keep shared data subscriptions in the existing wall backend. A slide change must not start a second feed. Unmount the outgoing view and dispose of its subscriptions.

**Migration.** Read old slides unchanged. Offer conversion of one visible, untransformed, stage-sized, bottommost `vizzy:slide/…` layer after checking the layout and entry. Atomically replace that layer with the binding. Require an author to resolve multiple, hidden, transformed or interleaved legacy layers before conversion. Preserve the old renderer for historical snapshots and pinned releases. Never rewrite Git history. For Git renames, flag unresolved references and offer explicit relinking by stage. Never guess by a similar filename.

## Release lifecycle

**A release pairs one immutable stage revision with at most one workspace build.** A stage can reuse a build across many slides. A release never follows the latest draft or Git branch. Keep the existing separate revision histories and workspace release collection.

1. **Review.** Capture the expected stage content revision, immutable source commit, configuration version and preview artifact digest. List referenced slides and elements, controllers, project overlay, backend, tasks and approved feeds. Flag uncommitted source edits. For an ordinary canvas with no selected project code, retain one-click **Save and publish** without requiring a workspace build.
2. **Validate.** Resolve every referenced entry with the correct kind against the exact compiled bundle, including legacy references. A missing optional controller uses the fallback. A missing screen or element blocks publication and identifies every affected slide. Include project-only programs explicitly even when the canvas has no code references. Do not silently enable schedules simply because a file exists. The first version should require accepting the entire bundle or cancelling.
3. **Freeze.** Flush known gateways, reread HEAD and check the reviewed revision. If content changed, show what changed and request review again. Save the immutable presentation revision. Reuse an existing saved revision only when it matches the review and is eligible for pinning.
4. **Pin.** Recheck authorization, source, settings and digest on the server. Bind the saved stage revision permanently to the verified artifact. Reuse an identical pin on retry. A different artifact requires a new stage revision even for a code-only change. A layout-only change can reuse a verified build with a new pin.
5. **Publish.** Compare the expected previous published revision and verify the pin before changing the stage pointer. Enforce this on every publish path, including shortcuts. Serialize pinning and publication for the revision. A failed build, flush, pin or publish leaves the previous release live. Record the last successful step so retry can resume from the saved revision. Never silently fall back to a canvas-only release.
6. **Launch.** New gallery launches use the published revision. Keep a running wall on its bound revision until explicit relaunch or rebind. The publication pointer determines scheduled work, while the wall binding determines the running backend. Warn authors if an older wall still depends on outputs from a superseded schedule.
7. **Roll back or branch.** Republish an earlier verified revision and rebind affected walls to restore both assets and code. This does not undo external effects or rewind live data. For editing, fork the slide snapshot and offer the pinned source commit as the starting point on a separate branch. Never reset a shared draft. The fork starts with clean collaboration history and needs its own release.

## Delivery and acceptance order

1. Round-trip bindings through MongoDB, Yjs, HTTP and the bus. Test older clients, concurrent rename and attach, duplicate, delete, restore and ambiguous legacy scenes.
2. Add the Studio picker, background row, usage list and explicit relinking. Verify a designer can build the four-slide example without editing configuration.
3. Exercise stage and controller preview, repeated mounts, cleanup and wall projection across gateways. Verify one shared feed and two independent Globe instances.
4. Enforce release validation and retries before enabling the new publication workflow. Test a missing entry, concurrent Git push, stale preview, failed pin, double click, code-only change, canvas-only change and rollback with a wall still running the previous release.
