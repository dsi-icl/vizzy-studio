# Redesign: Editor

Third slice of the Vizzy V2 redesign port: the slide editor (S05, S06, S07, S10), showing on a
wall (S15), the media panel and phone upload (S18).

## What changed

- Tool row (decision 69): Undo, Redo, Select V, Text T, Shapes R/O, Draw P, Eraser E, Media M,
  Web page W, Video, Live element L; Snap, Grid G, slides and inspector toggles, More (Refresh all
  screens…, Clear slide…, Keyboard shortcuts ?). It scrolls sideways when narrow and keeps its
  right-hand toggles in view; this fixes the stage cut off on the right at 1024 px.
- Draw and Eraser options float over the canvas: colour, width, dash (with dash-dot), Esc to stop.
- Inspector with Element, Slide, Layers and Media tabs. Position in screens, pixels on demand
  (decision 76). Below 1024 px it floats over the canvas and starts closed.
- Studio bar (via `StudioBarActions`): save note, _Show on wall_ / LIVE / _Stop live_, _Save
  version_ with ⌘S and a "What changed" note. LIVE draws the signal frame round the canvas.
- Slides rail: numbers, program name and cue, row menu (also on right-click, at the pointer), Move earlier/later,
  slide undo and redo, _Add from Code_. Layers rows: reveal Hide/Lock, row menu on right-click.
- Drag by touch in the slide and layer lists (touch sensor with a press delay).
- Shift+arrow resizes (decision 75); Esc deselects or leaves Draw/Eraser; Delete/Backspace delete.
- Stills only (13a): programs no longer run in the canvas; _Preview background_ / _Use preview
  still_ / _Clear still_ are gone.
- Upload dialog and the phone page restyled; the phone page keeps per-file errors and
  "Finalising upload…" (STU-P-194).

## Media panel folders and preview (18 Dec 2026)

The Media tab uses the folder model from `redesign-operations` (folder paths on uploads,
`mediaFolders` records for empty folders). A folder button at the top shows the open folder and
unfolds the folder list: All media, Unfiled and each folder, with New folder (Name, Inside) and per
folder Rename, Move and Remove folder (asks; files go to the parent). Each own file's tile has
_Move to folder_ (find a folder or _Create ‘name’_, with Inside); uploads go into the open folder
unless the Folder choice in the upload sheet says otherwise. Shared files show under All media
only. Clicking a tile still places it on the slide (decision 65, as at 68b610ec; the panel has no
list view); the eye button opens the full-size preview, as at 68b610ec, and the tile's buttons now
show on keyboard focus and carry names. Drag onto a folder is not offered here: tiles drag onto
the slide.

## Create in place (decision 82, 18 Dec 2026)

The media panel's upload sheet passes the folder manager, so its Folder choice can make a folder
in place (same `FolderPick` as Media and shared media).

## Studio bar at 1024 px (18 Dec 2026)

_Show on wall_ keeps its icon and caret below 1280 px; its name stays for screen readers and as a
tooltip, so the Studio bar fits on one line. The editor's _Slides panel_ toggle stays in place when
it hides the panel (within 0.01 px from the panes' fractional widths).

## Narrow widths (18 Dec 2026)

- Tool row: the tools scroll sideways in their own box (wheel scrolls it too) with a soft fade on
  the hidden edge; snap, grid, toggles and More stay fixed on the right. At about 1211 px no tool
  is cut off any more (checked: 434 px of tools in a 368 px box, wheel brings Live into view and
  the fade moves to the start).

## Live fixes and decisions 85 and 86 (18 Dec 2026)

- Split and Source open the right file from every way in: _Edit source_ (inspector, element
  settings), the name tag, selecting a live element, the mode switch (also ⌘E) and _Write a new
  element in Split…_ (new file in `elements/`). Each names it in the address (`entry`, `file` or
  `create`, `lib/sourceRequest.ts`); the open code editor acts on it, on a fresh load or already
  open, then drops it from the address.
- The whole-wall strip keeps the wall's shape and its frame matches the visible stage, also while
  scrolling.
- Maps no longer mount an empty deck.gl overlay, which leaked a WebGL device on every map mount
  and mode switch (a likely cause of the crashed white page; not reproduced visually).
- Dragging one selected layer moves every selected unlocked layer, live, as one undo step.
  Drawn lines can be grabbed, moved (alone or with others) and resized with the handles.
- Name tag on the selection (decision 85, from the product owner, 18 Dec 2026): above the frame,
  below it near the top edge, constant on-screen size. A live element's tag opens its file in
  Split; a media tag opens Media in its folder with the tile highlighted; other layers show their
  name. Also in the inspector for keyboard use. No tag for a multiple selection.
- _Replace…_ for images and videos (decision 86, from the product owner, 18 Dec 2026): picks or
  uploads another file of the same kind and keeps box, rotation, opacity, filters, order, name and
  id, in one undo step.
- Checked in the built-in browser on "Redesign check tidal ranges" (16 × 4): Split follows
  selection and _Edit source_; strip ratio and frame; group drag and one-step undo; line move and
  resize; tags near the top edge and their links; _Replace…_ keeps geometry and undo restores.
  New e2e tests in `editor-live-fixes.spec.ts` were not run locally.

## Source Studio bar (S08, 18 Dec 2026)

- Source's bar matches the editor's: the quiet note, _Show on wall_, _Save version_, then
  _Publish…_, on one row. The presentation and slide that receive live edits, and the link to show
  it in the presentation, moved to the preview panel's header beside the screen choice. The LIVE
  wall name uses the signal colour.
- The "Unsent copy … on this device" strip shows only real unsent copies. A tab closed while its
  last edits were saving no longer leaves a copy, and a copy whose text the shared draft already
  holds is removed instead of offered (decision 84).
- Checked in the built-in browser at 1440, 1280, 1024 and 768, light and dark, in Slides, Split
  and Source. `studio-bar-layout.spec.ts` measures the bar at 1440, 1024 and 768 (not run
  locally).

## Snap grid (decision 87, 18 Dec 2026)

- With Snap on, faint snap lines show over the stage only while a layer is dragged or resized, and
  go on release. Screen edges are slightly stronger; neutral stage tokens, no magenta. Zoomed far
  out, only the screen edges show.
- The step is set in the Slide tab as divisions per screen, across and down, and kept with the
  format, so every slide of that format snaps the same. Only divisors that give whole pixels are
  offered (16 px at the finest). Default 16 × 9 (120 px at 1920 × 1080). Drag, resize, group drag
  and keyboard nudges use the separate x and y steps.
- Checked in the built-in browser on the 16 × 4 format: lines appear while dragging and vanish on
  release; the dropped layer lands on 120 px steps; the Slide tab shows 16 × 9. The e2e test is in
  `editor-slide-tools.spec.ts` (not run locally).

## One background per slide (decision 88, 18 Dec 2026)

- A slide has one Background, chosen from a single field in the Slide tab. The picker has three
  groups: Plain (None, Solid colour), Built-in (Waves, Particles, I pattern) and From this project
  (the project's screen programs, plus _Create a new screen file…_). Picking another replaces it.
- The settings of whichever is chosen sit below the field: colours (background, atmosphere, motif
  1 and 2), seed and speed for a built-in; cue, restart on entry, parameters, reset and _Open
  source_ for a screen program. Continuous changes reach the slide every 250 ms.
- Built-ins ship with Vizzy. They are never files in the project or in Source, and never live
  elements. The editor shows a still of either kind (13a); the wall runs it.
- _Background style_ is no longer a layer kind: gone from the layers list and the inspector, and
  send to back no longer stops above it. The slide's `program` field now holds either a screen
  program (`kind: 'slide'`) or a built-in (`kind: 'builtin'`).
- Stored commits are moved once by `apps/web/tools/move-slide-backgrounds.ts` (a dry run unless
  `--apply`; it lists each commit and counts commits and slides). A visible background-style layer
  becomes the slide's built-in background, hidden ones are dropped, and a slide that already runs a
  screen program keeps it. A rewritten working copy drops the canvas checkpoints of those slides
  and its undo history. Readers accept only the moved format; there is no conversion on read.
  Harness and development fixtures are regenerated with slide backgrounds. Not yet run on any
  database.
- _Add from Code_ shares the screen program fields with the Slide tab.
- Checked in the built-in browser: picking Waves shows its still, a seed change persists after
  reload, and a slide that had an old style layer came back with an I pattern background. Unit
  tests cover the conversion; the e2e test is in `editor-slide-tools.spec.ts` (not run locally).

## Slide menu (decision 89, 18 Dec 2026)

- Right-click on the stage, a long press (550 ms, cancelled by moving), the context-menu key or
  Shift+F10 opens the slide menu. Right-clicking a layer that is not selected selects it first; a
  selected layer keeps the selection. The browser's own menu is suppressed on the stage only, and
  stays inside text editing and the code editor.
- What the selected kind can do comes first: _Edit text_ for text; fill, stroke, thickness and dash
  quick choices for shapes and lines (fill only when every layer is a shape), with _More in the
  inspector_; _Replace…_ and _Show in Media_ for images and video; _Edit code_ for a live element,
  which opens its file in Split. Then Cut, Copy, Paste, Duplicate, Delete; _Arrange_ (front,
  forward, backward, back); Lock, Hide, Rename. A multi-selection adds _Align_, whose submenu also
  holds _Distribute_ from three layers; kind items show only when every layer is the same kind.
  Empty stage: Paste and Select all, _Add here_ (text, rectangle, oval, web page, map at the
  pointer), _Background…_ (decision 88), and Snap and Grid. Items that do not apply are left out.
- One action registry (`lib/editorActions.ts`) holds each command's label, icon, shortcut and
  implementation. The slide menu, the tool row and its keys, the inspector's Arrange, Align and
  Distribute, the Layers and Slides row menus and the shortcuts dialog all read it. New keys: ⌘X, ⌘D, ⌘A,
  ⌘] and ⌘[ (one step), ⇧⌘] and ⇧⌘[ (front, back), ⇧⌘L (lock), ⇧⌘H (hide).
- Paste reads the system clipboard: images upload through the normal media upload and land at the
  pointer; text becomes a text layer, its box grown to fit as the text editor grows it; the editor's own copied layers win while the clipboard still
  holds the names that copy wrote. ⌘V uses the paste event, so it needs no clipboard permission.
- _Rename…_ gives a layer its own name (`config.label`, up to 80 characters), shown in Layers, the
  inspector and the menus; an empty name goes back to the default.
- Not in the menu: _Text colour_, because text colour lives in the text's rich text (the text
  toolbar sets it per selection).
- The Slides panel's row menus (Duplicate, Rename, Move earlier, Move later, Delete) run the same
  registry with the row's slide as their target; moves at the ends and deleting the last slide are
  left out rather than greyed.
- Unit tests cover which items show per selection, the keys, one-step ordering, distribution and
  what a paste puts down. The e2e tests are in `editor-slide-menu.spec.ts` (not run locally).

## Parity rows

| Row       | Outcome  | Notes                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STU-P-40  | Met      | Head or a given slide.                                                                                                                                                                                                                                                                                                                                                                               |
| STU-P-41  | Met      | "Slide editor unavailable" empty state with a link to Settings.                                                                                                                                                                                                                                                                                                                                      |
| STU-P-42  | Met      | Fonts gate: loading notice, or error with _Retry_ and _Fonts in Media_. "Loading slide…" overlay unchanged.                                                                                                                                                                                                                                                                                          |
| STU-P-43  | Met      | Connection banner unchanged.                                                                                                                                                                                                                                                                                                                                                                         |
| STU-P-44  | Met      | Breadcrumb in the Studio bar.                                                                                                                                                                                                                                                                                                                                                                        |
| STU-P-45  | Met      | Save note in the bar ("Saved 14:02", "Unsaved changes", "Saving…", "Not saved"); truncates first, with a tooltip, and hides below 1024 px.                                                                                                                                                                                                                                                           |
| STU-P-46  | Met      | _Save version_ with a note, ⌘S, failure keeps the draft and offers _Try again_. Checked in the browser.                                                                                                                                                                                                                                                                                              |
| STU-P-47  | Met      | Left panel (shell) and inspector both resizable and collapsible from the tool row.                                                                                                                                                                                                                                                                                                                   |
| STU-P-48  | Met      | Media tab _Upload_ opens the upload dialog.                                                                                                                                                                                                                                                                                                                                                          |
| STU-P-49  | Met      | Click places in the centre; drag onto the slide places at the pointer (checked: an image layer added).                                                                                                                                                                                                                                                                                               |
| STU-P-50  | Met      | Delete on an asset tile, removing its layers (current behaviour kept; not run in the browser).                                                                                                                                                                                                                                                                                                       |
| STU-P-51  | Met      | Shapes menu, R and O.                                                                                                                                                                                                                                                                                                                                                                                |
| STU-P-52  | Met      | Fill, stroke, stroke width 5–50, corner radius in the Element tab.                                                                                                                                                                                                                                                                                                                                   |
| STU-P-53  | Met      | Solid, dotted, dashed, dash-dot for shapes and the pen.                                                                                                                                                                                                                                                                                                                                              |
| STU-P-54  | Met      | Full colour picker on every colour row.                                                                                                                                                                                                                                                                                                                                                              |
| STU-P-55  | Met      | Draw P; a drawn line checked in the browser.                                                                                                                                                                                                                                                                                                                                                         |
| STU-P-56  | Met      | Eraser on a selected drawn line; size in the options bar (`EraserTool` props unchanged).                                                                                                                                                                                                                                                                                                             |
| STU-P-57  | Met      | Text T adds a layer; _Edit text_ in the Element tab; double-click unchanged.                                                                                                                                                                                                                                                                                                                         |
| STU-P-58  | Met      | Text editor toolbar unchanged.                                                                                                                                                                                                                                                                                                                                                                       |
| STU-P-59  | Met      | Map from _Live element_; latitude, longitude, zoom, pitch, bearing, style in the Element tab.                                                                                                                                                                                                                                                                                                        |
| STU-P-60  | Met      | Address, _Through Vizzy_, zoom, _Capture still_.                                                                                                                                                                                                                                                                                                                                                     |
| STU-P-61  | Met      | _Live element_ menu (L): the project's elements, Map, "Write a new element in Split…".                                                                                                                                                                                                                                                                                                               |
| STU-P-62  | Met      | _Settings…_ and _Edit source_.                                                                                                                                                                                                                                                                                                                                                                       |
| STU-P-63  | Removed  | Programs no longer run on the canvas (13a).                                                                                                                                                                                                                                                                                                                                                          |
| STU-P-64  | Question | The three buttons are removed. The automatic in-browser draft still stays as the only still source while server stills (13b) are open; without it a program background would show nothing.                                                                                                                                                                                                           |
| STU-P-65  | Met      | Slide tab _Background_ lists the project's screen programs with their settings (decision 88); _Add from Code_ in the Slides header.                                                                                                                                                                                                                                                                  |
| STU-P-66  | Met      | Built-in backgrounds are choices of the one Slide tab _Background_, not a layer (decision 88).                                                                                                                                                                                                                                                                                                       |
| STU-P-67  | Met      | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                           |
| STU-P-68  | Met      | _Synchronise_ switch.                                                                                                                                                                                                                                                                                                                                                                                |
| STU-P-69  | Met      | Playback controls and scrubber in the Element tab.                                                                                                                                                                                                                                                                                                                                                   |
| STU-P-70  | Met      | Filters for administrators.                                                                                                                                                                                                                                                                                                                                                                          |
| STU-P-71  | Met      | Column, row, width, height in screens, or X, Y, width, height in pixels; rotation; disabled when locked.                                                                                                                                                                                                                                                                                             |
| STU-P-72  | Met      | _Fit to wall width_.                                                                                                                                                                                                                                                                                                                                                                                 |
| STU-P-73  | Met      | Motion editor unchanged (not restyled).                                                                                                                                                                                                                                                                                                                                                              |
| STU-P-74  | Met      | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                           |
| STU-P-75  | Met      | Snap toggle.                                                                                                                                                                                                                                                                                                                                                                                         |
| STU-P-76  | Met      | Grid toggle, G.                                                                                                                                                                                                                                                                                                                                                                                      |
| STU-P-77  | Met      | Unchanged; the Element tab shows "n selected".                                                                                                                                                                                                                                                                                                                                                       |
| STU-P-78  | Met      | Six align buttons for a multi-selection, and distribute across or down from three (decision 89).                                                                                                                                                                                                                                                                                                     |
| STU-P-79  | Met      | _Bring to front_, _Bring forward_, _Send backward_, _Send to back_, with keys (decision 89).                                                                                                                                                                                                                                                                                                         |
| STU-P-80  | Met      | Drag by mouse or touch; icon and name; click selects.                                                                                                                                                                                                                                                                                                                                                |
| STU-P-81  | Met      | Hide and Lock on the row.                                                                                                                                                                                                                                                                                                                                                                            |
| STU-P-82  | Met      | Row menu (and right-click): Copy, Duplicate, Hide, Lock, Rename, Delete, from the action registry (decision 89).                                                                                                                                                                                                                                                                                     |
| STU-P-83  | Met      | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                           |
| STU-P-84  | Met      | Delete and Backspace; checked with undo.                                                                                                                                                                                                                                                                                                                                                             |
| STU-P-85  | Met      | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                           |
| STU-P-86  | Met      | Shift+arrow resizes (decision 75, replaces the 1° rotation); Esc deselects or leaves the tool. Checked.                                                                                                                                                                                                                                                                                              |
| STU-P-87  | Met      | Buttons and keys; checked.                                                                                                                                                                                                                                                                                                                                                                           |
| STU-P-88  | Met      | Slide undo/redo in the Slides header; checked on a move.                                                                                                                                                                                                                                                                                                                                             |
| STU-P-89  | Met      | More → _Clear slide…_ with confirmation.                                                                                                                                                                                                                                                                                                                                                             |
| STU-P-90  | Met      | More → _Refresh all screens…_ with confirmation.                                                                                                                                                                                                                                                                                                                                                     |
| STU-P-91  | Met      | _Add slide_.                                                                                                                                                                                                                                                                                                                                                                                         |
| STU-P-92  | Met      | Row menu _Rename_ or double-click.                                                                                                                                                                                                                                                                                                                                                                   |
| STU-P-93  | Met      | Row menu _Duplicate_.                                                                                                                                                                                                                                                                                                                                                                                |
| STU-P-94  | Met      | Row menu _Delete_.                                                                                                                                                                                                                                                                                                                                                                                   |
| STU-P-95  | Met      | Drag, or _Move earlier_ / _Move later_ (checked).                                                                                                                                                                                                                                                                                                                                                    |
| STU-P-96  | Met      | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                           |
| STU-P-97  | Met      | Program name and cue on the row.                                                                                                                                                                                                                                                                                                                                                                     |
| STU-P-98  | Met      | Overview strip made smaller (scale 0.1).                                                                                                                                                                                                                                                                                                                                                             |
| STU-P-99  | Met      | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                           |
| STU-P-100 | Met      | _Show on wall_ picker, asking the room (ring showing the time left on the server's 20 s request, _Cancel_ withdrawing it on the server so the Gallery's prompt goes at once; decision 93), not shown (_Ask again_), LIVE banner, magenta frame, _Stop live_ confirming "The wall is cleared." LIVE and _Stop live_ checked; asking and declined need a connected wall and were checked in code only. |
| STU-P-190 | Met      | Code for this project only with time left; expiry message. Question: the prototype says 30 minutes and offers _New code_; the server issues 15-minute links, so the dialog says so and a new code comes from reopening Upload. Changing the lifetime is a backend change.                                                                                                                            |
| STU-P-191 | Met      | "Checking the link", then the expired screen. Checked with a bad link.                                                                                                                                                                                                                                                                                                                               |
| STU-P-192 | Met      | _Choose photos and videos_, several at once.                                                                                                                                                                                                                                                                                                                                                         |
| STU-P-193 | Met      | Bar and % per file, "n of m uploaded", "Keep this page open", a done note. Checked by uploading from the QR link in a second tab.                                                                                                                                                                                                                                                                    |
| STU-P-194 | Met      | Error icon and "Not uploaded" per file; "Finalising upload…". Finalising checked; the error state is checked in code only.                                                                                                                                                                                                                                                                           |

Prototype parity gap closed (18 Dec 2026): the code editor's _Open files_ tabs (S08/S09,
`studio-source.js`). Source and Split share one state per working copy in this browser: the tabs,
the file shown, each file's cursor and scroll, and a dot on files edited since the last version.
Moving between Slides, Split and Source (also ⌘E) and reloading keep it. _Edit source_, the name
tag and _Write a new element in Split…_ add or focus a tab and leave the others open. The dot clears
when a version is saved, not when an edit is undone.

## Open decisions and backend needs

- 13b (how stills are captured) is open: the in-browser draft still remains (see STU-P-64).
- 13c/13d test runs with last-known data and a live-sources switch need backend work (a last-known
  data store, AUT-109..111); not built.
- Which built-in layers become code templates is open; built-in layers are unchanged.
- The phone page cannot name the project: the token check returns only the project id.
- Viewers can open a slide by its address and see the editing tools (current behaviour); edits do
  not save, and _Save version_ and _Publish…_ are hidden. Question: should viewers get a read-only
  editor? The editor's entry route denies viewers because it makes a working copy.
- S15 "connecting" (screen count) and "degraded" states are not built.
- At 1024 px the Studio bar wraps its actions to a second line (shell layout).

## Shared files changed

- `components/StudioWorkspace.tsx`: the editor can hide the slides panel outside Split.
- `components/WallBindingBar.tsx`: restyled; props unchanged (also used by Source's StudioLive).
- `components/WorkspaceFrame.tsx`: unused `editor` prop removed.
- `components/DraggableList.tsx`: mouse and touch sensors (slides and layers lists).
- `components/UploadDialog.tsx`: restyled (also used by Media and the admin assets page).
- `StrokeTool` and `EraserTool` props are unchanged.
- `lib/types.ts` slide `program`, `packages/db` commits (one-off move) and the wall, controller,
  release review, signage and viewer previews: the slide background union (decision 88).
- `packages/ui/components/dropdown-menu.tsx`: `DropdownMenuContent` takes an `anchor`, so a menu
  can open at a point (the slide menu, decision 89).
- `lib/types.ts` layer `config.label`: a layer's own name (decision 89).

## How checked

- `bun run lint` (no errors), `bun run test:unit` (only the three existing `SERVER_DATABASE_URL`
  failures). e2e not run; selectors updated for the new text.
- Built-in browser on the test project "Redesign editor check" as editor@example.test, at 1440
  dark and light, 1024, 768 and 390: drawing, Esc, Shift+arrow, Delete, ⌘Z, slide moves and slide
  undo, layer and slide menus by right-click, the shortcuts dialog, _Save version_ with ⌘S, the
  LIVE state and _Stop live_, media drag onto the slide, and the phone page through the QR link in
  a second tab at 390 (upload, done, expired). As viewer@example.test: no _Save version_ or
  _Publish…_.
- Phone uploads finish only when the dev server runs under Bun (`bunx --bun vite dev`); under
  Node the upload hook fails with "Bun is not defined" and stays at "Finalising upload…".
