# Mixing designed and programmable slides

**Phase 10 design.** The integration branch implements 10A–10D for staging. The guide takes precedence over proposed details below. See the [decision record](PHASE_10_DECISIONS.md) for approved scope and unresolved choices. The [staging guide](WORKSPACE_STAGING.md) describes the shipped workflow. [Open limitations](PRESENTATION_LIMITATIONS.md) tracks the gaps.

## Composing over a programmable background

With a programmable slide selected in Studio, choose **Preview background**. Studio builds the committed source on the linked branch and opens the same sandbox used in release review. Wait until the desired frame appears and choose **Use preview still**. The sandbox transfers a bounded bitmap of the visible media and simple text and closes. Konva places the image behind the editable layers in place of the ordinary slide background. Use **Refresh still** after code or media changes and **Clear still** to remove it.

The still lives in the local editor session. It creates no library asset, shared edit, undo operation or release change. The preview renders one overview with the current parameters and cue. It cannot reproduce the physical perspectives of every panel. The capture composites visible canvases, decoded images, video frames, solid fills and simple text in document order. It approximates text wrapping and omits complex CSS, stacking contexts, SVG paths and embedded frames. The bitmap fits within 1280 × 720 pixels. Some WebGL surfaces clear after presentation. Use release review to check the running program on individual panels. A gateway with an isolated build runner is required.

## One running order per stage

Studio owns the ordered list of slide instances. The workspace supplies reusable entries. Adding a source file makes it available to authors. It never inserts a slide, changes a running order or launches a task. A project can use the same workspace for a 64-screen wall and a signage stage with different slide selections.

| Position | Studio title  | Full-stage program | Editor layers                      |
| -------- | ------------- | ------------------ | ---------------------------------- |
| 1        | Welcome       | None               | Image, title and the Clock element |
| 2        | Live activity | Globe              | Legend and event branding          |
| 3        | Discussion    | None               | Video and captions                 |
| 4        | Closing view  | Globe              | Closing message                    |

Slides 2 and 4 have different slide IDs and overlays. Under the proposed lifecycle, the intervening video ends the first Globe instance. Both resolve to the same compiled Globe program in a release. A correction to the shared source affects both on the next release. Removing slide 2 leaves the source and slide 4 intact.

## Authoring interactions

- **Add slide → Blank** creates a normal designer slide. **Add slide → From Code** lists discovered slide screens. Choosing Globe creates one slide after the current one. Creating a new entry from this picker scaffolds the screen file and prompts for placement once the write succeeds.
- **Slide settings → Background** lets an author attach, replace or remove the program on an existing slide without disturbing its ID or layers. The background fills the stage, follows layout changes and cannot be dragged, cropped or reordered. The layer panel shows a distinct background row with **Open source** and **Preview**.
- **Insert element** adds a movable, resizable program anywhere in the layer stack. Multiple independent instances are allowed. Authors who want a draggable visualization use an element.
- **Duplicate** copies the reference and overlays into a new slide instance. **Rename slide** changes only its title. **Delete slide** removes only the placement. Show reverse references across stages before renaming or deleting a source entry.
- **Preview stage** renders a particular canvas snapshot and build together, including controller selection. Show the source revision and stale-build indicator. Preview cannot acquire production leases, dispatch live commands or start schedules. Show unavailable data explicitly.
- **Code** lists screens and the project controller and shows where each is used. Unplaced screens remain available. Project overlays, backend processes and schedules appear separately in the release review because they can affect a stage without a slide placement.

## Data and runtime contract

Keep the existing slide ID, title, order and layers. Add one optional typed field on the slide, for example `program: { kind: "slide", name: "Globe" }`. Absence means an ordinary canvas. Resolve by entry kind and logical name from workspace discovery, never by array position, display title or a branch URL. No author-maintained manifest. Keep existing `vizzy:element/Clock` references for movable layers.

Store the optional binding in the stage’s collaborative slide index keyed by slide ID. Apply changes as explicit attach, replace or detach operations with the expected prior binding. An older client omitting the field must preserve it. Reject concurrent replacements with a visible conflict. Preserve the field through metadata writes, hydration, checkpoints, copy, branch and immutable snapshots. Deletion wins over a delayed attach. Keep canvas history separate until there is an explicit undo design for slide-level commands.

Project a single full-stage surface below the layer stack. Render the existing project screen overlay in its separate role. Send the project controller slide events and per-placement parameters. Use standard controls when there is no project controller. An element never changes the controller. Expose the slide instance ID to the SDK and use it to distinguish local state on repeat placements. Keep shared data subscriptions in the existing wall backend. A slide change must not start a second feed. Dispose of the outgoing view and its subscriptions when its background instance changes.

**Compatibility.** Leave experimental web layers unchanged. No automatic migration is planned. Never rewrite Git history. For Git renames, flag unresolved references and offer explicit relinking by stage. Never guess by a similar filename.

## Continuous backgrounds across slides

**Agreed behavior.** The default keeps the current background running when the next destination uses the same program. Studio should offer **Restart on entry** for independent views. A linked strip would indicate continuity. TypeScript declarations generate Studio controls for each placement. Supply the resulting values and an optional cue on slide entry.

For example, start Globe on a world view, move to London on the second slide and show a live data layer on the third. The author changes text and images independently on each slide. The same globe keeps its camera, GPU resources and local interaction state while the SDK receives the new destination. Jumping directly to London must work without visiting the world view first.

### Identity and lifetime

- Reuse the stable program entry within a launch unless the destination requests a restart. No explicit group IDs are required for this proposal. Re-evaluate continuity on navigation after reordering.
- Compare the outgoing and incoming placements on actual navigation, including jumps, reverse navigation and loops. Within the same wall launch and pinned release, keep the frame mounted on each screen when the entry matches and restart is off. Replace only the foreground. Never mount the same background twice for a crossfade. Keep controller selection tied to the active slide.
- Changing programs, entering a plain slide, stopping the launch or switching release disposes the instance. Returning later mounts it fresh. A temporary transition mask or reconnect to the same launch does not itself end the group. A browser restart loses local state. Preview has its own isolated lifetime.

### Proposed SDK contract

```ts
// Proposed API, available to a screen program and its controller.
const unsubscribe = vizzy.onSlideChange(({ current, reason, effectiveAt }) => {
    const view = views[current.cue ?? 'world'] ?? views.world;
    globe.setView(view, { animate: reason === 'navigate', effectiveAt });
});
``

On subscription, deliver the current slide immediately. Subsequent events include previous and current slide IDs and cues, launch ID, monotonic navigation sequence, effective server time and reason (mount, navigate or resync). A fresh mount has no previous slide. Re-entering a slide after another visit is a new navigation. Metadata refreshes and duplicate or stale sequences do not restart animations. After a gap, reconcile to the latest destination and time. Cancel superseded transitions. Return an unsubscribe function and clear listeners on disposal.

The gateway supplies authoritative navigation metadata through the existing wall bus. The wall host owns the frame outside the slide-keyed subtree and forwards updates over its existing MessagePort after the guest subscribes. Buffer the latest state during startup. A late screen uses synchronized time to catch up. Use the same contract in preview. No extra WebSocket per background.

Each screen receives the event independently. A 64-screen wall can run 64 visual callbacks. For shared actions such as starting a feed or updating a counter, deliver one logical navigation command to the leased wall backend, deduplicate by launch and sequence and checkpoint the result. Screen callbacks must never assume exactly-once delivery. External effects require their own idempotency strategy.

### Release and acceptance

Freeze placement parameters, restart choices and cues with the presentation snapshot. Changing a cue or a restart choice can reuse the verified build. Changing program code requires a new build. Preview the exact group transitions before pinning. A new launch starts from its current slide even on rollback. Never carry guest memory across releases.

Test forward, backward, direct entry, rapid skipping, repeated hydration, reconnect, late screen join and an interrupted animation. Assert a single mount per linked run, fresh state on explicit restart, correct foreground changes and disposal across a plain slide or release switch. Verify multiple screens produce a single logical backend action.

## Release lifecycle

**A release pairs one immutable stage revision with at most one workspace build.** A stage can reuse a build across many slides. A release never follows the latest draft or Git branch. Keep the existing separate revision histories and workspace release collection.

Studio presents one action with step-by-step progress and retry feedback. Offer an isolated unpublished preview on a selected wall before publishing.

1. **Review.** Capture the expected stage content revision, immutable source commit, configuration version and preview artifact digest. List referenced slides and elements, controllers, project overlay, backend, tasks and approved feeds. Flag uncommitted source edits. For an ordinary canvas with no selected project code, publish a saved version without requiring a workspace build; working copies are never published (decision 91).
2. **Validate.** Resolve every referenced entry with the correct kind against the exact compiled bundle, including legacy references. An absent project controller uses standard controls. A missing screen or element blocks publication and identifies every affected slide. Include project-only programs explicitly even when the canvas has no code references. Do not silently enable schedules simply because a file exists. The first version should require accepting the entire bundle or cancelling.
3. **Freeze.** Flush known gateways, reread HEAD and check the reviewed revision. If content changed, show what changed and request review again. Save the immutable presentation revision. Reuse an existing saved revision only when it matches the review and is eligible for pinning.
4. **Pin.** Recheck authorization, source, settings and digest on the server. Bind the saved stage revision permanently to the verified artifact. Reuse an identical pin on retry. A different artifact requires a new stage revision even for a code-only change. A layout-only change can reuse a verified build with a new pin.
5. **Publish.** Compare the expected previous published revision and verify the pin before changing the stage pointer. Enforce this on every publish path, including shortcuts. Serialize pinning and publication for the revision. A failed build, flush, pin or publish leaves the previous release live. Record the last successful step so retry can resume from the saved revision. Never silently fall back to a canvas-only release.
6. **Launch.** New gallery launches use the published revision. Keep a running wall on its bound revision until explicit relaunch or rebind. Keep release-specific schedules available to still-bound walls where safe. See C16 for the unresolved policy on overlapping jobs.
7. **Roll back or branch.** Republish an earlier verified revision and rebind affected walls to restore both assets and code. This does not undo external effects or rewind live data. For editing, fork the slide snapshot and offer the pinned source commit as the starting point on the Git branch paired with the presentation branch. Never reset a shared draft. The fork starts with clean collaboration history and needs its own release.

## Delivery and acceptance order

1. Round-trip bindings through MongoDB, Yjs, HTTP and the bus. Test older clients, concurrent rename and attach, duplicate, delete, restore and unchanged experimental scenes.
2. Add the Studio picker, background row, usage list and explicit relinking. Verify a designer can build the four-slide example without editing configuration.
3. Exercise stage and controller preview, repeated mounts, cleanup and wall projection across gateways. Verify one shared feed and two independent Globe instances.
4. Enforce release validation and retries before enabling the new publication workflow. Test a missing entry, concurrent Git push, stale preview, failed pin, double click, code-only change, canvas-only change and rollback with a wall still running the previous release.
```

## Keeping an entry stable across renames

New Studio slide and element templates start with `// @vizzy-id OriginalName`. Keep this first line when moving the file or renaming its directory. Existing projects can add the marker with the current entry name before moving it. A paired slide controller follows the slide identity. Change the marker when copying a component to create a distinct entry. IDs are unique within each kind. The build rejects duplicates. Files without the marker keep their path-derived names. Previously pinned releases stay immutable. Local preview supports stable IDs starting in SDK 0.8.1. SDK 0.8.0 derives names from paths.
