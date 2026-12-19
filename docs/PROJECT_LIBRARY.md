# Project library pilot

Open **Administration → Projects** as an administrator or operator. The Quarry project list is unchanged. See the [screen catalogue](admin-review/index.html) for both themes and the [multi-instance handover](MULTI_INSTANCE_HANDOVER.md) for integration requirements.

While you stay in Administration, returning to a tab restores its search, page and scroll position. A reload clears these temporary filters. Save a view to reuse the same project filters later. In Projects, press **/** or **Ctrl/⌘ K** to focus search, **↑** or **↓** to focus a result, **Enter** to open its details and **Esc** to return to the result.

## Review the library

**Administration → Overview** opens the staff landing page. The top totals cover active projects. In the sidebar choose a review list to use the same live condition in Projects, including bulk previews. Archived projects remain available through Projects.

- **Health** flags missing local files, unresolved slide references, failed media processing, projects with no recorded owner and projects unchanged for 180 days. Expand **Affected items** for examples and links to failed jobs. Media checks and comparisons respect project access. External URLs are never fetched.
- **Storage** totals recorded asset sizes. Group by project, organisation or owner. Multiple owners share the attributed bytes equally. Totals exclude hidden and removed assets, public library storage, generated variants and tiles. They are not a disk usage report.
- **Duplicates** groups matching sequences of indexed slide text (at least 24 characters) and identical files (SHA-256, up to 64 MiB, excluding Deep Zoom). Select a code to compare matches. Check before archiving. There is no automatic deletion or merging.
- **Bulk history** combines the batches of each operation in the audit log. It shows the latest 100 operations, including skipped counts. Open a project drawer for its 20 most recent audit events when you have project access.
- In **Projects**, set filters and choose **New collection → Smart collection**. The saved conditions are visible to all staff. Matches are recalculated with the current viewer’s permissions. Only the creator can rename or remove that definition. Use manual collections for drag and drop.

## Check processing

**Administration → Processing** shows worker heartbeats, coverage, attempts, durations and a paged job list. Select a status to filter and select again to clear. The dashboard polls every five seconds. Coverage is the latest inspection snapshot. Workers without a heartbeat for 35 seconds are shown offline.

Operators can inspect progress. Administrators can request a new inspection with **Check library** and retry a failed or stalled job. Check that its source and a compatible worker are available first. A retry resets the attempt count. It does not restore a lost original. The job ID connects an entry to server logs. Raw processor output stays on the server.

## Find a presentation

- Use **Ctrl/⌘ K** or **/** to focus search. Search everything includes project fields, staff notes and current slides you can access. Narrow the scope to metadata, notes, drafts or published slides. The scope applies when you enter text.
- Open a project to inspect up to eight matching slides across active stages. Preview opens the existing viewer at that slide. Editable heads also offer the editor. Both links open separately so the search stays in place.
- Search the Tags, Organisations and Owners pickers. Select several values in each. A project must match at least one selection in each active picker. Choose **Require every selected tag** to narrow tag matches. Older views retain their saved conditions until you remove the conditions chip. Click **All labels** to switch to **Any label**. A saved view remembers the query, selections, labels and sorting.
- Switch between table, compact and grid. Drag a column boundary to resize, or focus it and use the arrow keys. Double-click to reset its width. **Columns** controls ordering and visibility. Layout and sorting are stored per account in the current browser.

## Find words inside images

New image uploads are scanned in the background. **Search everything** and **Image text (OCR)** include recognised words once the image appears on an accessible slide. Open the slide preview to check a match. An image with no clear words is a successful scan with no search hits.

To cover earlier uploads or retry missed scans, choose **Image text (OCR) → Scan existing images → Start scan**. A manual selection limits scanning to those projects. Without a selection, the scan respects project filters and ignores the search phrase and scope so you can discover new matches. **Select all matching** uses the complete filtered search. Keep the dialog open while scanning. Stop after a batch and run again to resume.

All project editors use the same upload endpoint. When Deep Zoom is enabled, the site's image policy routes large images and TIFFs to the tile worker. OCR never reads tiled assets, their previews or derived tiles. The OCR limits below apply even when Deep Zoom is disabled. They do not change upload eligibility or wall rendering.

- The scanner reads single-frame local PNG, JPEG, WebP, AVIF and TIFF files up to 10 MiB, 12 million pixels and 5,120 pixels on either edge. It checks the file size and image header before decoding.
- It reads the original when it fits those limits. Otherwise it reads the largest stored size that fits, so a 4032 × 3024 photo is read from its 3,200-pixel copy. No new image is created. An image with no fitting size is skipped, and **Processing** shows "Skipped: Too large to read text from". An image whose sizes are still being made is retried after 30 seconds.
- English Tesseract runs locally in a WebAssembly worker. Input is scaled to fit within 2,000 × 2,000 pixels. Words below 60% confidence are discarded. A result needs at least two letters or digits in total. Up to 16,000 characters are retained.

## Work with several projects

- Shift-click checkboxes to select a range. Outside inputs, **Ctrl/⌘ A** toggles the current page, **Esc** clears the selection and the arrow keys change pages. Use **Select all matching** for a larger result set.
- Drag a project onto a collection to prepare an addition. Dragging a selected project includes the current selection. The **Collections** button works without dragging. Review the target and eligible projects before applying.
- Use **Undo changes** in the results dialog within ten minutes for label or collection assignments. Only the original actor can undo the latest assignment on each project. The operation skips superseded changes and removed definitions.
- **Metadata** replaces one field across eligible projects. Public tags are comma-separated. A blank description or tag list clears that field. This affects the project itself and requires administrator or project editing access. There is no one-click undo for metadata or collaborator edits.
- CSV exports include ID, title, organisation, description, tags, visibility and update time. Manual selection exports those rows. No selection or all matching exports the current results. Staff notes, labels, collections and slide text are excluded.

## Implementation notes

The shared admin route owns navigation, the page title and action slot. ProjectLibrary takes data, callbacks, optional controls, extra cells and selection from its host. ResourceTable and TableDisplay use TanStack Table. The staff route debounces changes with TanStack Pacer. Keep staff-only queries in the host and use a separately authorised data source for any future user-facing library.

The staff server functions require operator middleware. Slide search applies project membership or administrator access to both pagination and bulk targeting. It follows current heads and published commits on non-archived stages. General project metadata remains available to staff. Project visibility alone does not confer access to a private draft.

One elected observer per media pool follows changes to projects and commits on the MongoDB replica set. It checks current heads and published slides in batches, refreshing stale projectSlideIndex entries. A ten-minute sweep repairs missed changes and queues eligible historical images. Asset changes and OCR completion also schedule a coalesced inspection. Searches verify version stamps and repair cold or expired entries on demand. Projections have a seven-day TTL. The database account needs change stream and index privileges.

Regular media and OCR workers share a pool identified by a durable .vizzy-pool marker in ASSET_DIR. Keep that marker with the originals when moving storage. All interchangeable gateways must use the same MongoDB replica set and the same writable filesystem with hard-link support. Never copy the marker onto independent volumes. Video originals awaiting processing live under .video-inputs on that volume. Private attempt directories keep partially written outputs out of the final paths. Only completed files are linked into place. The worker reconciles sizes, previews and blurhashes even when the asset is inserted after the job completes.

MongoDB grants one 30-second lease per claim. Workers renew active leases. An expired attempt cannot complete the job. Regular media and OCR retry up to three attempts in total. Low confidence, blank images and skipped inputs finish normally. Waiting for stored sizes does not use an attempt. Recognition never delays upload completion. Existing queued image and OCR jobs can be adopted if the original is on this volume. Drain old videos with machine-local temporary inputs before retiring their host. In-progress Tus transfers still need their original upload storage. Deep Zoom keeps its own queue and uses IMAGE_DEEP_ZOOM_NODE_ID as the shared worker pool ID.

This isolated branch uses a shared filesystem. Integrate the cluster branch’s object storage adapter before using it with bucket-only installations. Verify takeover and tile serving in staging before rollout.

The Nitro build copies the worker, engine, WebAssembly binary and English model to the server output and fails if any of them is missing or empty. OCR results persist in projectImageText, keyed by asset ID. Searches recheck asset visibility, version, project membership and current slide references. Outdated entries are excluded and replaced on the next scan. Include this derived collection in data retention and permanent deletion procedures.

## Verification

Set LIBRARY_TEST_MONGO to a disposable replica set URI. From the repository root run the following commands. CI's unit suite runs the first command's tests against the test stack's MongoDB replica set. With `CI` set they fail instead of skipping when LIBRARY_TEST_MONGO is missing.

```sh
bun test apps/web/src/server/projectLibrary.test.ts apps/web/src/server/libraryOcr.test.ts apps/web/src/server/governance.test.ts
bun apps/web/tools/test-media-recovery.ts
bun apps/web/tools/benchmark-library.ts
```

The recovery test starts competing Bun processes, expires the winning lease and verifies the replacement worker publishes variants and reconciles metadata. The benchmark compares cold and warm queries from two database clients on 3,000 synthetic presentations with ten slides each. Run apps/web/tests/e2e/project-library.spec.ts using the seeded Playwright harness for the staff shell and regular user checks. apps/web/tests/e2e/image-text-search.spec.ts uploads a rendered poster to a slide in the harness's production Bun server, waits for the media worker's OCR job and finds the project through the Image text search.
