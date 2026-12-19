# Redesign: Studio and Versions

Second slice of the Vizzy V2 redesign port: the Studio shell (bar, project menu, editing modes),
the project list and creation, Overview and Settings, Source and Split, Versions, publishing,
Media, Run and the controller page.

Data model as built: a format is a project stage (its own release pointer, decisions 23 and 68);
a paired branch is a workspace branch with one slide working copy per format; _Save version_ in
Source is a code commit; version numbers are counted per format, oldest first, in the client.
Release numbers are stored on the server (decision 92): a saved version gets its format's next
number the first time it is published, from the `releaseSequences` counter, and keeps it.

## Shell API (for the Editor slice)

- `components/StudioShell.tsx`: `StudioShell` (bar: breadcrumb, format switch, branch switch,
  Slides / Split / Source with ⌘E, _Publish…_; project menu, compact while editing),
  `StudioBarActions` (portal into the bar for _Show on wall_, save state, _Save version_),
  `editLink(projectId, mode, { branch, format })`, `lastEditMode`, `useStudioFormat`,
  `chooseFormat`, `useBranches`. The editor route (`editor/route.tsx`) already hosts the shell.
- `components/StudioWorkspace.tsx`: `StudioWorkspace` (one left panel in every mode, remembered
  size; Split puts slides above files), `StudioFiles` (portal into the files area),
  `useFilesPanel` (Source's _Files_ toggle).
- `components/SourceWorkspace.tsx`: `SourceWorkspace({ projectId, branch, embedded })`; Split
  embeds it under the canvas in `$slideId.tsx`.
- `components/PublishDialog.tsx`: `PublishDialog`, `UnpublishDialog`, `useMayPublish`.
- `lib/versions.ts`: `versionsOf`, `versionName`. `lib/projectRole.ts`: `projectRoleOf`,
  `canEditIn`, `formatLabel`.
- The editor's `WallBindingBar` still sits in `EditorToolbar`; the Editor slice can move it into
  the bar with `StudioBarActions`.

## Parity rows

| Row       | Outcome | Notes                                                                                                                                                                                                                                                                                                                            |
| --------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STU-P-01  | Met     | Cards by default, table view; view kept per person. S01 default/table checked at 1440 light and dark, 375 dark.                                                                                                                                                                                                                  |
| STU-P-02  | Met     | Archived and Listed badges on cards and rows.                                                                                                                                                                                                                                                                                    |
| STU-P-03  | Met     | First three tags and number of people.                                                                                                                                                                                                                                                                                           |
| STU-P-04  | Met     | Sort menu (Recent, Name, Format) and sortable headers.                                                                                                                                                                                                                                                                           |
| STU-P-05  | Met     | Search on name, organisation or tag.                                                                                                                                                                                                                                                                                             |
| STU-P-06  | Met     | _Show archived_ (checked: archive, show, restore).                                                                                                                                                                                                                                                                               |
| STU-P-07  | Met     | Card menu _Archive_ / _Restore_; Settings _Archive project…_ (owners).                                                                                                                                                                                                                                                           |
| STU-P-08  | Met     | Menu: Open, _Unpublish…_ (with impact) when published, disabled "Publish (save a version first)". _Open in the Gallery_ omitted: no Gallery page per project exists.                                                                                                                                                             |
| STU-P-09  | Met     | "Create your first project" empty state, plus "No projects match".                                                                                                                                                                                                                                                               |
| STU-P-10  | Met     | _New project_ in the page head.                                                                                                                                                                                                                                                                                                  |
| STU-P-11  | Met     | Decision 104: no title-only creation. S02 asks for a name and a wall format chosen from the facility's displays, with no custom size for anyone; form and `$createProject` both require the format. Projects, formats and signage loops take only a display's layout, and the server refuses any other (`requireDisplayLayout`). |
| STU-P-12  | Not met | No duplicate-name check exists, so no "name taken · Open it". Backend needed: a name lookup at creation.                                                                                                                                                                                                                         |
| STU-P-13  | Met     | Rail: Overview, Edit, Media, Versions, Run (administrators), Settings (not viewers). Audit log from Overview; controller page from Settings (administrators).                                                                                                                                                                    |
| STU-P-14  | Met     | Breadcrumb "Projects / name".                                                                                                                                                                                                                                                                                                    |
| STU-P-15  | Met     | Clone address and command under Versions › Local development.                                                                                                                                                                                                                                                                    |
| STU-P-16  | Met     | Overview subtitle "Draft saved … · Release n (Version m) is in the Gallery", from the stored release number (decision 92).                                                                                                                                                                                                       |
| STU-P-17  | Met     | Custom-render projects publish from the bar _Publish…_ and unpublish from Versions, per format.                                                                                                                                                                                                                                  |
| STU-P-18  | Met     | Overview _Needs attention_: walls showing it, services running n of m, walls on an earlier release (with _Publish…_), per-version problems (_Review_), Run link.                                                                                                                                                                 |
| STU-P-19  | Met     | Name.                                                                                                                                                                                                                                                                                                                            |
| STU-P-20  | Met     | Organisation.                                                                                                                                                                                                                                                                                                                    |
| STU-P-21  | Met     | Description.                                                                                                                                                                                                                                                                                                                     |
| STU-P-22  | Met     | Tag input with suggestions and remove.                                                                                                                                                                                                                                                                                           |
| STU-P-23  | Met     | Listed / Not listed. Question: Unlisted and Hidden have no decision (AUT-95 open) and no backend.                                                                                                                                                                                                                                |
| STU-P-24  | Met     | Custom controller address with http(s) check and help.                                                                                                                                                                                                                                                                           |
| STU-P-25  | Met     | Custom wall address; proxy and compatibility switches once valid.                                                                                                                                                                                                                                                                |
| STU-P-26  | Met     | _Choose from media_: images only, click order, _Done_.                                                                                                                                                                                                                                                                           |
| STU-P-27  | Met     | Numbered grid with _Remove_.                                                                                                                                                                                                                                                                                                     |
| STU-P-28  | Met     | Full-size preview with _Download original_.                                                                                                                                                                                                                                                                                      |
| STU-P-29  | Met     | Autosave after 1.2 s with expected values, "Saving…" then "Saved just now"; no _Save changes_.                                                                                                                                                                                                                                   |
| STU-P-30  | Met     | Settings People: email, role, _Add_ (owners); "Already in this project". Checked: added viewer@example.test.                                                                                                                                                                                                                     |
| STU-P-31  | Met     | Role select, remove, last owner kept (disabled with tip). Question: PD 33 roles (Operator, Administrator) are platform roles; project roles stay Viewer/Editor/Owner.                                                                                                                                                            |
| STU-P-32  | Met     | _Make owner_ with confirmation (S04/make-owner wording; dialog opened and cancelled).                                                                                                                                                                                                                                            |
| STU-P-33  | Met     | Project audit page kept, restyled, linked from Overview _Audit log_ for audit viewers. Its move into Operations A08 is the Operations slice's.                                                                                                                                                                                   |
| STU-P-101 | Removed | Decision 1: stages are formats; _Add format…_ replaces _Add stage_.                                                                                                                                                                                                                                                              |
| STU-P-102 | Met     | Settings Formats: _Change…_ (name, wall, warning when the wall changes), _Add format…_ with wall presets; clash with another format refused.                                                                                                                                                                                     |
| STU-P-103 | Removed | Decision 1: _Make default_ and stage archive removed, with their server functions.                                                                                                                                                                                                                                               |
| STU-P-104 | Met     | _Unpublish…_ lists the Gallery, walls, services, tasks and checkpoints from the impact endpoint.                                                                                                                                                                                                                                 |
| STU-P-105 | Met     | _Open in editor_ per format.                                                                                                                                                                                                                                                                                                     |
| STU-P-106 | Met     | Versions: per-branch timeline, version numbers, pinned-code marker, working copy "not a version yet", code history. Expandable node detail not built.                                                                                                                                                                            |
| STU-P-107 | Met     | _View_ on each version (read-only viewer).                                                                                                                                                                                                                                                                                       |
| STU-P-108 | Removed | Decision 15: _Promote_ removed (UI and `$promoteBranchHead`). _Merge into main_ not built: Backend needed (field-level slide merge, decision 15). Main is not protected: Editors save on it (decision 34) and Git pushes to it are accepted, so its row reads "Editors save here" (decision 90).                                 |
| STU-P-109 | Met     | _Publish…_: choose a saved version, impact confirmation; _Review and publish_ (ReleaseReview) for versions with code. The working copy is never offered and the server refuses it (decision 91).                                                                                                                                 |
| STU-P-110 | Met     | Roll back by publishing an earlier version from the Publish dialog; _Edit from here_ on a release fixes it on a new branch.                                                                                                                                                                                                      |
| STU-P-111 | Met     | ReleaseReview unchanged, opened from _Review and publish_.                                                                                                                                                                                                                                                                       |
| STU-P-112 | Met     | Same; _Publish_ pins the version.                                                                                                                                                                                                                                                                                                |
| STU-P-113 | Met     | Same (try on a wall).                                                                                                                                                                                                                                                                                                            |
| STU-P-114 | Met     | Version viewer kept; header simplified, _Back_ goes to Versions.                                                                                                                                                                                                                                                                 |
| STU-P-115 | Met     | _Edit from here_ / _Edit from this version_ open a new paired branch from the version's pinned code; link and fork options removed (decision 3).                                                                                                                                                                                 |
| STU-P-120 | Met     | Collaborative editor kept in `SourceWorkspace`.                                                                                                                                                                                                                                                                                  |
| STU-P-121 | Met     | Save state in the bar ("Draft saved · not a version yet").                                                                                                                                                                                                                                                                       |
| STU-P-122 | Met     | Leave guard (`useBlocker`) while edits are unsent.                                                                                                                                                                                                                                                                               |
| STU-P-123 | Met     | _Review local copy_, _Delete copy_ (confirmed).                                                                                                                                                                                                                                                                                  |
| STU-P-124 | Met     | WorkspaceChanges kept; its differences use the merge view (see Code differences).                                                                                                                                                                                                                                                |
| STU-P-125 | Met     | Session lock with _Reopen Studio_.                                                                                                                                                                                                                                                                                               |
| STU-P-126 | Met     | _New file_ by kind in the explorer.                                                                                                                                                                                                                                                                                              |
| STU-P-127 | Met     | Per-folder new file.                                                                                                                                                                                                                                                                                                             |
| STU-P-128 | Met     | Path checks unchanged.                                                                                                                                                                                                                                                                                                           |
| STU-P-129 | Met     | Filter.                                                                                                                                                                                                                                                                                                                          |
| STU-P-130 | Met     | _Collapse folders_.                                                                                                                                                                                                                                                                                                              |
| STU-P-131 | Met     | Avatars per file.                                                                                                                                                                                                                                                                                                                |
| STU-P-132 | Met     | Files over 256 KB marked "Git only".                                                                                                                                                                                                                                                                                             |
| STU-P-133 | Met     | _Delete file_ with confirmation.                                                                                                                                                                                                                                                                                                 |
| STU-P-134 | Met     | Left panel and preview resizable and remembered; _Files_ and _Preview_ toggles hide them.                                                                                                                                                                                                                                        |
| STU-P-135 | Met     | Preview status, "Showing the last good build", _Retry preview_.                                                                                                                                                                                                                                                                  |
| STU-P-136 | Met     | StudioPreview kept.                                                                                                                                                                                                                                                                                                              |
| STU-P-137 | Met     | PreviewRuntime kept.                                                                                                                                                                                                                                                                                                             |
| STU-P-138 | Met     | _Test {name}_ for server entries.                                                                                                                                                                                                                                                                                                |
| STU-P-139 | Met     | _Show on wall_ (StudioLive) in the bar.                                                                                                                                                                                                                                                                                          |
| STU-P-140 | Met     | Starter: _Edit in Studio_, _Develop locally_, _New file_ (checked at 390 dark).                                                                                                                                                                                                                                                  |
| STU-P-141 | Met     | Branch switch in the bar, "draft" marker.                                                                                                                                                                                                                                                                                        |
| STU-P-142 | Met     | _New branch_ (from main), _Edit from here_.                                                                                                                                                                                                                                                                                      |
| STU-P-143 | Met     | _Rename…_ (Vizzy and Git).                                                                                                                                                                                                                                                                                                       |
| STU-P-144 | Met     | _Archive…_ (removes the Git ref) and _Restore_.                                                                                                                                                                                                                                                                                  |
| STU-P-145 | Met     | Versions: code history, pushes and resolved edits (WorkspaceActivity), last push by whom.                                                                                                                                                                                                                                        |
| STU-P-146 | Met     | Local development tab (WorkspaceGit).                                                                                                                                                                                                                                                                                            |
| STU-P-147 | Met     | One-hour password, _Revoke my passwords_.                                                                                                                                                                                                                                                                                        |
| STU-P-148 | Met     | Local preview with linked media.                                                                                                                                                                                                                                                                                                 |
| STU-P-149 | Met     | _Save version_ dialog with a message (⌘S).                                                                                                                                                                                                                                                                                       |
| STU-P-150 | Removed | Decision 2/15: _Test & release_ and build pinning removed from Source.                                                                                                                                                                                                                                                           |
| STU-P-151 | Met     | _Linked media_ in the explorer.                                                                                                                                                                                                                                                                                                  |
| STU-P-152 | Met     | _Task settings_ link (administrators).                                                                                                                                                                                                                                                                                           |
| STU-P-153 | Met     | Bar note replaces the footer.                                                                                                                                                                                                                                                                                                    |
| STU-P-154 | Met     | Run for administrators only (decision 60); others see "Run is for administrators".                                                                                                                                                                                                                                               |
| STU-P-155 | Met     | "Server code from the … release".                                                                                                                                                                                                                                                                                                |
| STU-P-156 | Removed | Decision 10: workers and slots removed (UI and `deployment.workers`).                                                                                                                                                                                                                                                            |
| STU-P-157 | Met     | Services: state, mode, last checkpoint, restarts.                                                                                                                                                                                                                                                                                |
| STU-P-158 | Met     | _Restart_, confirmed.                                                                                                                                                                                                                                                                                                            |
| STU-P-159 | Met     | _Pause_ / _Resume_ with consequence text.                                                                                                                                                                                                                                                                                        |
| STU-P-160 | Met     | Modes sheet and schedule editor.                                                                                                                                                                                                                                                                                                 |
| STU-P-161 | Met     | Feeds tab.                                                                                                                                                                                                                                                                                                                       |
| STU-P-162 | Met     | Walls tab with "Earlier release".                                                                                                                                                                                                                                                                                                |
| STU-P-163 | Met     | Files tab reads archived source.                                                                                                                                                                                                                                                                                                 |
| STU-P-164 | Met     | Tasks: _Cancel schedule_, _Restart_, per-minute activity, and the leases table in Activity (OPS-P-177).                                                                                                                                                                                                                          |
| STU-P-165 | Met     | Logs sheet per service or task.                                                                                                                                                                                                                                                                                                  |
| STU-P-166 | Met     | "Uploads not yet indexed" in Files.                                                                                                                                                                                                                                                                                              |
| STU-P-170 | Met     | Grid and list.                                                                                                                                                                                                                                                                                                                   |
| STU-P-171 | Met     | Compact view; view kept per person.                                                                                                                                                                                                                                                                                              |
| STU-P-172 | Met     | Sort by size and date.                                                                                                                                                                                                                                                                                                           |
| STU-P-173 | Met     | Media / Fonts.                                                                                                                                                                                                                                                                                                                   |
| STU-P-174 | Met     | Folder list with counts (also on phones), New folder, Rename, Move, Remove folder, drag files onto a folder, _Move to folder…_ for a file or a selection, upload into a folder.                                                                                                                                                  |
| STU-P-175 | Met     | Full-size preview and video; click anywhere on a list or compact row (or Enter on it), or the grid thumbnail.                                                                                                                                                                                                                    |
| STU-P-176 | Met     | _Download original_.                                                                                                                                                                                                                                                                                                             |
| STU-P-177 | Met     | _Delete…_ with confirmation. Backend needed: Trash (decisions 14, 31) does not exist, so delete stays permanent and says so.                                                                                                                                                                                                     |
| STU-P-178 | Met     | Processing states, polling every 5 s.                                                                                                                                                                                                                                                                                            |
| STU-P-179 | Met     | Upload dialog unchanged.                                                                                                                                                                                                                                                                                                         |
| STU-P-180 | Met     | _Keep video originals_ unchanged.                                                                                                                                                                                                                                                                                                |
| STU-P-181 | Met     | Data upload unchanged.                                                                                                                                                                                                                                                                                                           |
| STU-P-182 | Met     | Empty state with upload.                                                                                                                                                                                                                                                                                                         |
| STU-P-183 | Met     | Shared assets marked "Shared", no Move or Delete.                                                                                                                                                                                                                                                                                |
| STU-P-195 | Met     | S19 for administrators: HTML, script-free preview, save failure, empty, not-administrator.                                                                                                                                                                                                                                       |
| OPS-P-97  | Met     | Project audit page kept: outcome and resource filters, refresh, grouped repeats, payload, load on scroll; restyled with tokens, filters stay visible when empty.                                                                                                                                                                 |
| OPS-P-98  | Met     | Reached from the project's own Overview (_Audit log_ beside _View all_), for people who may view audits.                                                                                                                                                                                                                         |
| OPS-P-158 | Met     | Add by email with a role.                                                                                                                                                                                                                                                                                                        |
| OPS-P-159 | Met     | People list.                                                                                                                                                                                                                                                                                                                     |
| OPS-P-160 | Met     | Role select. Question: as STU-P-31.                                                                                                                                                                                                                                                                                              |
| OPS-P-161 | Met     | _Make owner_ (decision 78).                                                                                                                                                                                                                                                                                                      |
| OPS-P-162 | Met     | Remove.                                                                                                                                                                                                                                                                                                                          |
| OPS-P-163 | Met     | Last owner protected (role and remove disabled, tip).                                                                                                                                                                                                                                                                            |
| OPS-P-164 | Removed | Decision 60: Run for administrators only.                                                                                                                                                                                                                                                                                        |
| OPS-P-165 | Met     | Release line on Run.                                                                                                                                                                                                                                                                                                             |
| OPS-P-166 | Removed | Decision 10.                                                                                                                                                                                                                                                                                                                     |
| OPS-P-167 | Met     | Services table.                                                                                                                                                                                                                                                                                                                  |
| OPS-P-168 | Met     | _Pause_ / _Resume_.                                                                                                                                                                                                                                                                                                              |
| OPS-P-169 | Met     | _Restart_ (confirmed).                                                                                                                                                                                                                                                                                                           |
| OPS-P-170 | Met     | Decision 60: a service row opens its details on Run (administrators): owner node, generation, recoveries, pending, checkpoint with Git and contract, warm standby (sent to administrators only).                                                                                                                                 |
| OPS-P-171 | Met     | Run history.                                                                                                                                                                                                                                                                                                                     |
| OPS-P-172 | Met     | Walls tab.                                                                                                                                                                                                                                                                                                                       |
| OPS-P-173 | Met     | Files tab.                                                                                                                                                                                                                                                                                                                       |
| OPS-P-174 | Met     | Activity tab.                                                                                                                                                                                                                                                                                                                    |
| OPS-P-175 | Met     | Logs sheet.                                                                                                                                                                                                                                                                                                                      |
| OPS-P-176 | Met     | Unindexed uploads.                                                                                                                                                                                                                                                                                                               |
| OPS-P-177 | Met     | Decision 60: Activity tab, _Leases_ (release and service, lease holder and expiry, last checkpoint, resumes, last failure).                                                                                                                                                                                                      |
| OPS-P-178 | Met     | _Cancel schedule_ and _Restart_ for a task.                                                                                                                                                                                                                                                                                      |
| OPS-P-179 | Met     | Feeds switches (administrators).                                                                                                                                                                                                                                                                                                 |
| OPS-P-180 | Met     | Modes sheet.                                                                                                                                                                                                                                                                                                                     |
| OPS-P-181 | Met     | Schedules editor, "Keep running while this release is on a wall".                                                                                                                                                                                                                                                                |

Editor (STU-P-40..99) and Phone upload (STU-P-190..194) rows belong to the Editor slice.

## Media folders and row preview (18 Dec 2026)

Project Media (S11) uses the folder model and parts from `redesign-operations` (see its notes:
folder paths on uploads, `mediaFolders` records for empty folders, path rewriting in
`@repo/db/media-folders`). Editors get New folder (Name, Inside), per folder Rename, Move and
Remove folder (asks; files and folders go to the parent), drag files or the selection onto a
folder, _Move to folder…_ in each file's menu and for a selection (find a folder or _Create
‘name’_, with Inside), and the upload sheet's Folder choice (the open folder by default). The
folder list replaces the phone dropdown, so phones can manage folders too. Viewers see folders
without the actions. Rows in List and Compact open the full-size preview when clicked anywhere or
with Enter; checkboxes, the menu and Shift or ⌘/Ctrl-click select instead (at 68b610ec only the
thumbnail and the eye button opened it). Grid opens it from the thumbnail. Shared files appear
under All media only, as before, and cannot be selected or moved here.

## Create in place (decision 82, 18 Dec 2026)

- The branch chooser in the Studio bar is a `PickOrCreate` popover: find a branch, or type a new
  name and Enter to make it from main (in Vizzy and in Git) and switch to it; _Manage branches…_
  stays below. `useCreateBranch` (in `StudioShell.tsx`) is the one way to make a branch, also
  used by Versions' _New branch_. Main must be saved as a version first; that refusal is a toast.
  People who cannot read branches (viewers) get no Create.
- Project Media's upload sheet passes the folder manager so its Folder choice can make a folder
  in place.

## New tabs (decision 83, 18 Dec 2026)

Changed: Versions' release _Preview_ and each version's _View_ (release previews); the live
element's _Show in presentation_; _Edit source_ in an element's settings and _Open source_ in
the background picker (both open Source from a dialog in the editor, so leaving in the same tab
would close the dialog and lose the editor's place; kept as new tabs, now with the shared link).
Left in the same tab: the project menu, the Studio bar (format and branch choosers, _Manage
branches…_), Slides / Split / Source, breadcrumbs, _Open in Edit_, _Open Source_, _Open Media_ and
_Edit in Studio_ inside Source (all within Studio). The local preview window opened by _Connect_
in Source stays a script-opened window: Studio talks to it, so it is not a link.

## Noise text (decision 84, 18 Dec 2026)

Removed: the intros of Versions ("Releases are what the Gallery and walls show…"), the audit log
and New project; the asides "You can view this project" (Details) and "Each format has its own
release" (Releases); the people list's role summary (it keeps "Only an owner changes who is
here." for people who are not owners); "The wall the slides are laid out for…" under Wall format;
"Enter adds a tag." (the tag field now offers _Create ‘tag’_); "Read-only data approved by
operators." above feeds; Run's log line is now "Kept for an hour. Don’t log personal data."
Kept: "The Gallery does not list this format." and other release states, the controller page's
description (what setting it does), Run's descriptions, branch and archive consequences,
"Only people who may publish can change the release…" (says whom to ask), the phone upload
instructions, and every confirmation's consequences.

## One-line Studio bar (18 Dec 2026)

The Studio bar never wraps, so the project menu does not drop when the editor's actions join it
(measured: icons at the same x and y on Overview and in the editor at 1024 and 1440). Below 1280 px
the "Projects /" crumb hides (the Studio tab leads there) and the project name truncates at
160 px. The page's quiet note takes the room left over and truncates first, with its text as a
tooltip; it never counts towards the bar's width. In Slides, Split and Source, below 1024 px
_Save version_ and _Publish…_ move into a _More actions_ menu at the end of the bar (S08). Checked
at 1440, 1280, 1024 and 768 in all three modes: one 60 px row, nothing past the edge, and the mode
switch and _Publish…_ at the same x in every mode.

## Narrow widths (18 Dec 2026)

- Project Media compact table is fixed-layout with set widths for kind, size, added and actions;
  the name cell takes the rest and wraps, so it no longer scrolls sideways at 1211 px (checked
  with a long name: 641 px scroll width in a 641 px box, was 714).

## Code differences (18 Dec 2026)

Every code difference in Source (_View changes_, _Resolve conflict_: your unsent edits, the shared
file, and _Compare result with shared file_) uses one renderer, `components/CodeDiff.tsx`, in
place of the old `<pre>` line list. It is a read-only CodeMirror merge view with the code editor's
theme, language (JavaScript/TypeScript with JSX by extension, plain text otherwise) and token
colours, following light and dark. Side by side from 900 px, one unified column when narrower.
Removed lines in the danger colour (`--err`), added in the success colour (`--ok`), the changed
characters within a line stronger; unchanged stretches longer than four lines fold to "n unchanged
lines". Past the bounds in `lib/codeDiff.ts` (300,000 characters or 10,000 lines per side, or a
line over 4,000 characters, as in minified code) it says _Diff too large_ and never hands the text
to the merge view. Conflict merging (`lib/draftMerge.ts`) is unchanged. Versions and release
review show no code differences.

## Questions and backend needed

- Settled by decision 92: release numbers are stored per format. Releases published before the
  change are numbered by `apps/web/tools/number-releases.ts` (dry run; `--apply` to write).
- Question: STU-P-23, Unlisted and Hidden.
- Question: STU-P-31 / OPS-P-160, project roles Operator and Administrator (PD 33).
- Backend needed: STU-P-12 duplicate-name lookup; STU-P-108 _Merge into main_ (field-level
  slide merge), then the server refusal of direct pushes and saves to main (decision 90, later); STU-P-177 Trash; automatic branch naming (branches from _Edit from here_ get a
  generated key until renamed); expandable timeline nodes need per-version build results.

## How checked

- `tsc --noEmit`, `bun run lint` (no errors), `bun run test:unit` (only the three existing
  `SERVER_DATABASE_URL` failures).
- Built-in browser as admin@example.test on the test project "Redesign check tidal ranges":
  Overview, Versions, Settings (add person, _Make owner_ dialog), Audit log, Source starter, the
  editor in the shell, at 1440, 768 light, 390 dark. Compared with S01, S02, S04, S04/settings,
  S04/make-owner in the prototype. Forks checked Media, Run and the controller page at 1440 light
  and 390 dark, and S01/S02.

## Left over

- Not checked in the browser as editor@example.test or viewer@example.test; role states are
  checked in code only. Publishing and unpublishing were not run (no published test project).
- e2e specs still using old text: `workspace-application` ("Tasks and feeds", "Upload assets"),
  `workspace-debug` ("Runtime activity"), `named-assets`, `project-admin-regressions`,
  `workspace-release` ("Upload assets"). e2e was not run.
- The test project and its viewer@example.test membership remain.

## Run counts (decision 95, 18 Dec 2026)

The Run page's walls table counts connected screens and controllers on every server of the
cluster (`clusterWallPresence`, carried in the peer ping), in its _Screens_ and _Controllers_
columns. It no longer reads the wall record's unpersisted `connectedNodes`.

## Run access and crashed services (OPS-59, decision 60)

The server, not only the browser, keeps the Run page for administrators: `GET run` (services,
tasks, logs and run history) and the service and task controls answer 403 to anyone else,
publishers and Operators included, and to an administrator acting as someone else. Overview and
Versions read `GET runtime`, a summary for project editors (releases, walls showing them,
per-version problems and each service's state) without logs or run detail. A service whose last
attempt failed shows **Crashed**, and the _Restarts_ column counts the restarts Vizzy made after
crashes or lost workers. The pack's "n of 5" is not shown: the runtime has no restart limit.
