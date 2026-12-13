# Phase 10 design decisions

These are product directions and engineering proposals, not a record of deployed features. See the [mixed-slide design](MIXED_SLIDES.md) and [limitations register](PRESENTATION_LIMITATIONS.md). Question numbers refer to the authoring design review.

## Authoring

- **A1, A4 approved.** One optional full-stage background plus ordinary layers and reusable programmable elements. No fixed element count in the authoring model. Resource budgets still apply. TypeScript declares editable parameters, defaults and constraints. Generate Studio controls from the declaration, validate values against the selected build and save values with each placement. No separate author configuration file.
- **A2, A3 open.** Using the same program on two slides can mean either continuing the running view or starting again. The simpler proposal is to continue automatically when navigating between placements of the same background within one launch. Provide a restart option. A different background or a plain slide ends the instance. Keeping an invisible view alive through unrelated slides is a separate decision. Test resource consumption first.
- **A5, A6 declined.** Use the project controller with slide events and parameters. No new controller inheritance system or automatic conversion of experimental web layers. Preserve existing prototype rendering for compatibility.

## Releases

- **B7–B9 approved.** One operation with visible progress through review, build, validation, snapshot, pin and publication. Show the current step, actionable errors and retry state. Block missing or broken references. A failure leaves the previous release published. Running walls keep their release until explicitly relaunched.
- **B10–B11 approved.** Associate each presentation branch with its own Git branch. On restoration offer to start from the pinned source. Preserve uncommitted work. Release identity always uses immutable revisions, even after a branch moves.
- **B12 approved.** Provide an explicit unpublished preview on a selected physical wall. Identify the preview and target wall, keep production publication unchanged, isolate preview state and restore the prior binding on exit if it has not since changed. Test interruptions and expiry.

## Execution and recovery

- **C13 approved.** A navigation on wall A yields one logical backend event regardless of screen count or gateway count. A separate navigation on wall B gets its own event. Each screen may animate. The gateway records the navigation with the binding change so rapid transitions survive polling. A leased worker may retry after failover. Deduplicate by wall, launch and navigation sequence, committing the processed sequence with the state change. External services need idempotency support for safe retries.
- **C14–C15 approved with scope clarification.** Screens keep disposable local state. Only backend code can persist shared state. Offer a project-scoped SDK store backed by MongoDB with optional wall keys, named collections, conditional writes and versioned records. Enforce project isolation through the host SDK. Keep database credentials outside guest code. Use process memory for hot data. A replacement worker restores checkpoints and replays retained events. Purely in-memory data can be lost. A project-wide subscription needs its own leased owner across walls. Sharing a collection alone does not prevent duplicate upstream connections.
- **C16 preferred, policy under review.** Today the runtime runs a backend per bound wall and release, but schedules only the published release. Proposed eligibility for release-specific work is published **or** still bound to an active wall. Two walls on the same old release share one schedule. Retire it after the last wall leaves. Explicit disable, archive and revocation must still stop work. Distinguish shared project jobs from version-specific jobs so overlapping releases cannot both perform the same external action. Test stale bindings, overlapping incompatible state schemas, lease loss and rollback.

## Collaboration and operations

- **D17–D18 approved.** Recover per-editor history after reconnect and gateway failover. Include slide creation, deletion, duplication and ordering. Restore against stable identities and preserve intervening edits by others. Define retention and conflict handling before implementation.
- **D19 open.** Proposed behavior is one undo per gesture. Dragging five selected layers together requires one undo. Five independent drags require five.
- **D20 deferred.** Retain temporary reconnect support. Durable offline browser editing is out of scope for now.
- **D21 approved.** Separate durable entity identity from compact transport addresses. Uniqueness comes from allocation and conflict handling. A larger integer alone does not solve competing writers. Keep an explicit mapping and reject stale packets after address reuse.
- **E22 approved.** Design rolling upgrades with compatible peer messages, schema transitions and rollback. Protocol 5 still requires coordinated deployment today.
- **E23 open.** The checkpoint here is compressed Yjs editing state used to reopen a slide. It is separate from programmable backend data. Measure size and latency first. Consider separate MongoDB documents before offloading large immutable blobs to SeaweedFS. If offloaded, write and verify the object before atomically changing its MongoDB pointer. Test backup, restore and delayed cleanup.
- **E24 preferred.** Define per-presentation budgets for CPU, memory, elapsed execution and outbound traffic. Measure representative workloads before choosing limits and show authors which budget was reached.
