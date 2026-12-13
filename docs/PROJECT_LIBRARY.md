# Project library pilot

Open **Administration → Projects** as an administrator or operator. The Quarry project list is unchanged.

## Find a presentation

- Use **Ctrl/⌘ K** or **/** to focus search. Search everything includes project fields, staff notes and current slides you can access. Narrow the scope to metadata, notes, drafts or published slides. The scope applies when you enter text.
- Open a project to inspect up to eight matching slides across active stages. Preview opens the existing viewer at that slide. Editable heads also offer the editor. Both links open separately so the search stays in place.
- Search the Tags, Organisations and Owners pickers. Select several values in each. A project must match at least one selection in each active picker. Choose **Require every selected tag** to narrow tag matches. Older views retain their saved conditions until you remove the conditions chip. Click **All labels** to switch to **Any label**. A saved view remembers the query, selections, labels and sorting.
- Switch between table, compact and grid. Drag a column boundary to resize, or focus it and use the arrow keys. Double-click to reset its width. **Columns** controls ordering and visibility. Layout and sorting are stored per account in the current browser.

## Find words inside images

Choose **Scan images** and then **Start scan**. A manual selection limits scanning to those projects. Without a selection, the scan respects project filters and ignores the search phrase and scope so you can discover new matches. **Select all matching** uses the complete filtered search. Keep the dialog open while scanning. Stop after a batch and run again to resume.

**Search everything** and **Image text (OCR)** both include recognised text. Results link to the source slide. Check the preview to verify uncertain readings. Scan again after adding or replacing images.

English Tesseract runs in a local WebAssembly worker. It reads referenced PNG, JPEG, WebP, AVIF and TIFF uploads or their previews. Remote URLs, inline data, SVG markup and video frames are excluded. Files above 32 MiB or 40 megapixels fail the size check. Recognition uses at most 2,000 pixels per side and retains up to 16,000 characters per asset.

## Work with several projects

- Shift-click checkboxes to select a range. Outside inputs, **Ctrl/⌘ A** toggles the current page, **Esc** clears the selection and the arrow keys change pages. Use **Select all matching** for a larger result set.
- Drag a project onto a collection to prepare an addition. Dragging a selected project includes the current selection. The **Collections** button works without dragging. Review the target and eligible projects before applying.
- Use **Undo changes** in the results dialog within ten minutes for label or collection assignments. Only the original actor can undo the latest assignment on each project. The operation skips superseded changes and removed definitions.
- **Metadata** replaces one field across eligible projects. Public tags are comma-separated. A blank description or tag list clears that field. This affects the project itself and requires administrator or project editing access. There is no one-click undo for metadata or collaborator edits.
- CSV exports include ID, title, organisation, description, tags, visibility and update time. Manual selection exports those rows. No selection or all matching exports the current results. Staff notes, labels, collections and slide text are excluded.

## Implementation notes

The shared admin route owns navigation, the page title and action slot. ProjectLibrary takes data, callbacks, optional controls, extra cells and selection from its host. ResourceTable and TableDisplay use TanStack Table. The staff route debounces changes with TanStack Pacer. Keep staff-only queries in the host and use a separately authorised data source for any future user-facing library.

The staff server functions require operator middleware. Slide search applies project membership or administrator access to both pagination and bulk targeting. It follows current heads and published commits on non-archived stages. General project metadata remains available to staff. Project visibility alone does not confer access to a private draft.

Search derives plain text from stored commits on demand. The first content search can take longer. MongoDB stores the derived projection in projectSlideIndex, keyed by commit ID with a stamp covering the projection version, updatedAt, contentRevision and _version. The database account needs permission to create its seven-day TTL index. On expiry projections rebuild from source as needed. Asset names and staff notes are matched at query time. No cluster listener or process-local index is required.

The Nitro build copies the worker, engine and English model to the server output. OCR results persist in projectImageText, keyed by asset ID. Searches recheck asset visibility, version, project membership and current slide references. Outdated entries are excluded and replaced on the next scan. Include this derived collection in data retention and permanent deletion procedures.

Run the server tests against a disposable MongoDB instance by setting LIBRARY_TEST_MONGO and running `bun test apps/web/src/server/projectLibrary.test.ts apps/web/src/server/libraryOcr.test.ts`. The browser suite is in `apps/web/tests/e2e/project-library.spec.ts`. Before a wider rollout, measure first and repeat searches against a representative library and validate the shared projection with multiple instances.
