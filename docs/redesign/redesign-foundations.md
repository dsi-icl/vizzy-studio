# Redesign foundations

First slice of the Vizzy V2 redesign port: tokens, logo and favicon, the kit, the global bar,
the footer, sign-in and first-run setup, the legal pages and the shared resizable panes.

## Parity rows

| Row      | Outcome               | Notes                                                                                                                                                                             |
| -------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GAL-P08  | Met                   | Sign-in shell in the app shell; signed-in users go on to Studio (checked in the browser).                                                                                         |
| GAL-P09  | Met                   | "Welcome to Vizzy Studio", email field with message, _Continue_ disabled until the address is valid (now really disabled: it subscribes to the form), _Cancel_ to home.           |
| GAL-P10  | Met                   | On-screen email keyboard follows the keyboard toggle, which sits under the form (decision 75 keeps the toggle on sign-in for the Gallery device).                                 |
| GAL-P11  | Met                   | _Send a one-time code_ step with "Signing in as …", spinner, _Use a different email_, error toast. Unreachable magic-link view deleted (PLT-76). Title now "Sign in with a code". |
| GAL-P12  | Met                   | Six code boxes, keypad, keyboard digits, paste, auto-submit, "Verifying…", wrong code clears with a toast, success opens Studio (checked with a seeded account).                  |
| GAL-P13  | Met                   | Behaviour unchanged (`_auth/route.tsx`).                                                                                                                                          |
| GAL-P14  | Met                   | Welcome step with the "Security model" note; _Continue_ asks for a setup code. Title now "Set up Vizzy Studio".                                                                   |
| GAL-P15  | Met                   | "Check the server terminal": _I have the code_, _Print new code_, _Back_.                                                                                                         |
| GAL-P16  | Met                   | Setup-code field, _Validate code_ (Enter submits).                                                                                                                                |
| GAL-P17  | Met                   | All fields kept; TLS options are kit checkboxes; submit reads _Save and send code_.                                                                                               |
| GAL-P18  | Met                   | Code step with keypad and _Back to details_; resumes at the saved phase; ends at sign-in. Not run end to end (the local stack is already bootstrapped).                           |
| GAL-P91  | Met                   | Logo links home; full logotype from 640 px, mark alone on phones.                                                                                                                 |
| GAL-P92  | Met                   | Tabs Gallery and Studio.                                                                                                                                                          |
| GAL-P93  | Met                   | Operations tab by role or permission, signage-only users go to Signage (same rule as before).                                                                                     |
| GAL-P94  | Met                   | Signed-out bar: theme and _Sign in_ (hidden on the sign-in pages themselves).                                                                                                     |
| GAL-P95  | Met                   | Account menu shows name, email and role; _Sign out_ asks "Sign out?" with the email; no failure message (decision 74).                                                            |
| GAL-P96  | Met                   | Light / Dark / System in the bar and the account menu; System by default; applied before first paint (ScriptOnce kept).                                                           |
| GAL-P97  | Removed from the desk | Decision 75. `KeyboardToggle` lives in `components/KioskTools.tsx` for the Gallery slice; still shown on sign-in and setup.                                                       |
| GAL-P98  | Removed from the desk | Decision 75. _Refresh page_ is in the Gallery device menu (`GalleryRoomHeader.tsx`, `refreshPage`).                                                                               |
| GAL-P99  | Removed from the desk | Decision 75. _Full screen_ is in the Gallery device menu (`GalleryRoomHeader.tsx`, `useFullscreen`).                                                                              |
| GAL-P100 | Met                   | Acting banner on every screen except the wall, with _Stop acting as …_ (decision 46).                                                                                             |
| GAL-P101 | Met                   | _Stop acting as …_ in the banner (no confirmation) and in the account menu (with confirmation).                                                                                   |
| GAL-P102 | Met                   | Toasts restyled (neutral raised surface, toned icon).                                                                                                                             |
| GAL-P103 | Met                   | No bar or footer on `/wall`, `?l=gallery` or `?l=wall` (checked). The acting banner also stays off the wall.                                                                      |
| GAL-P104 | Met                   | Input classes unchanged; kit uses `touch-only:` for 48 px targets.                                                                                                                |
| GAL-P105 | Met                   | Behaviour unchanged.                                                                                                                                                              |
| GAL-P106 | Met                   | Sign-out and stop-acting both lock recovery tabs (`lib/signOut.ts`).                                                                                                              |
| GAL-P107 | Met                   | Footer text kept as today.                                                                                                                                                        |
| GAL-P108 | Met                   | Footer clock.                                                                                                                                                                     |
| GAL-P109 | Met                   | _Privacy notice_ and _Third-party notices_ are working links.                                                                                                                     |
| GAL-P110 | Met                   | One 32 px footer, bordered, scrolls sideways when narrow (variant merged, decision 70).                                                                                           |
| GAL-P111 | Met                   | Privacy page: _Back_, five sections, contact mailto, kit page head.                                                                                                               |
| GAL-P112 | Met                   | Notices: download link, build, build date, _API version_, licence groups with details and text; loading, error (with _Retry_) and empty states.                                   |
| GAL-P113 | Not owned             | Gallery footer line belongs to the Gallery slice. The desk `/gallery` page still has the footer.                                                                                  |

## Create in place (decision 82, 18 Dec 2026)

`PickOrCreate` (`packages/ui/components/pick-or-create.tsx`) is the one picker for things people
can also make: a search field over the list; a name that does not exist adds _Create ‘name’_ as
the last row; Enter picks an exact match, the only match, or Create; arrow keys move through the
rows; `createExtra` holds the quiet _Inside_ choice for nested things and shows only while Create
is offered; `isSelected` marks picked rows (several for labels, one for collections and folders).
Leaving out `onCreate` hides Create for people who may not make one. Callers make the item with
the same server function as the side panel, so a refusal arrives as a toast. `TagInput` keeps
its chip field but offers _Create ‘tag’_ as the last suggestion the same way, on kit tokens.

## New tabs (decision 83, 18 Dec 2026)

Rule: a link opens a new tab when someone leaves an area to look at something elsewhere while
keeping their place: from Operations into Studio (_Open project_, _Open slide_, _Preview slide_,
_Edit in Studio_), Gallery, wall, controller and dev pages opened from Studio or Operations,
release previews, external pages (documentation, Git host, notices, mail) and files the browser
shows. Moving within an area (project menu, Studio bar, Slides / Split / Source, breadcrumbs, the
Operations side menu) stays in the same tab, and room devices (Gallery device, controller page,
wall screens) never open tabs. Each such link is `NewTabLink` (a route, built with the router's
`createLink` so the router leaves the click to the browser) or `NewTabAnchor` (a plain `href`)
from `apps/web/src/components/NewTabLink.tsx`: a real link with `target="_blank"`,
`rel="noopener noreferrer"`, a small ↗ and "(opens in a new tab)" in its accessible name, so
⌘-click and the browser's menu work. Each slice lists its own places.

Changed here: footer _Privacy notice_, _Third-party notices_ and the mail link; the privacy
page's contact address; the notices page's _API version_ and each package's repository and home
page.
Left: _Download full notice file_ (a download, not a page); the area tabs in the global bar
(moving between areas, not looking elsewhere); the Gallery device's _About this screen_ mail link
(room device).

## Noise text (decision 84, 18 Dec 2026)

Removed: the third-party notices page's subtitle ("Generated from the dependencies…").
Kept: the privacy notice's "Last updated" date (a legal fact).

## Side rail keeps its icons in place (18 Dec 2026)

Open and compact share one padding (12 px), the item padding (12 px), the 16 px icon box and the
36 px row, so compact = 12 + 12 + 16 + 12 + 12 = 64 px and only the labels go; items are no
longer re-centred and the vertical padding no longer changes. Measured with
`getBoundingClientRect` in the built-in browser: the project menu's six icons sit at x 24 and
y 146, 184, 222, 260, 298, 336 both on Overview (open, 232 px) and in the editor (compact, 64 px),
at 1440 and at 1024 px wide; row left edges (12) and heights (36) match too. The Operations menu
has the same x (24) open at 1440 and 1024 and compact below 1024; rows below the open group move
up there because its sub-items (which have no icon) are hidden when compact.

## Clear global bar on the desk Gallery (18 Dec 2026)

`GlobalBar` takes `variant` (`solid` by default, `clear`); `AppShell` passes `clear` on the desk
`/gallery` only (the Gallery device, `?l=gallery`, has its own header and no global bar). Clear
drops the panel fill and the bottom border; logo, tabs, theme and account keep their tokens, so
they read on the page background in light and dark (checked at 1440 px in both). The Gallery
scrolls inside its own list below the bar, so nothing passes under it and no backdrop is needed.
Every other page keeps the solid bar.

## Narrow widths (18 Dec 2026)

- Footer: the text scrolls sideways inside its own box and the clock sits outside it, so at 390 px
  the page no longer widens and at 1024 px the clock is never clipped (checked: page width equals
  viewport at 375, 390 and 1024 px; clock right edge at 359, 374 and 1008).
- `NewTabLink` and `NewTabAnchor` are `relative`, so the hidden "(opens in a new tab)" note stays
  inside the link. Before, it escaped the footer's scroll box and widened the page to 644 px at
  375 px.

## Prototype references checked

- F01 identity-and-tokens (palette, type, sizes, logo and glyph): tokens and `Logo`, `WallGlyph` (`boxed` fits it in the fixed list box, decision 70).
- F02 component specimens (buttons, fields, menus, sheets, navigation, feedback): kit restyle.
- F03 context-bar: global bar anatomy compared side by side at 1440 px.
- F04 light and dark: both themes checked on real screens.
- F05 toasts, errors, offline, loading: `sonner`, `ErrorNotice`, `OfflineBanner`, `Skeleton`, `Progress`.
- F06 responsive: bar and footer at 1440, 1024, 768 and 390 px.

## How it was checked

- `bun run lint` (type-aware, type-checked): no errors; one new warning (`role="progressbar"` in
  `Progress`, kept because a native `<progress>` cannot draw the indeterminate sweep).
- `bun run test:unit`: 498 pass; the 3 failures are the existing database-less tests, same as the base.
- Built-in browser on the local stack: Studio list, project info, Source empty state, editor,
  Operations (overview, users, project library), Gallery, controller, landing, legal pages,
  sign-in with a seeded account (wrong and right code), sign-out confirmation, acting as a user
  and stopping. Widths 1440, 1024, 768 and 390; light and dark.

## Left for later slices

- Operations navigation on the `SideRail` component (the admin area still uses its tabs).
- Gallery device menu with the kiosk tools, and the Gallery footer line (GAL-P113).
- `Sheet` adoption for side dialogs such as the staff tools panel.
- Decision 105: the theme, list views and sorts, hidden panels and resizable pane sizes are stored
  on the person's account (`lib/accountPreferences.ts` owns the shape and limits) and follow them
  between machines. Pane sizes are kept per window size class (compact, medium, wide, large), so a
  laptop and a large monitor each keep their own. Signed out, the theme stays in the browser.
- The editor stage can be clipped at the right when the window is narrow; seen at 1024 px,
  not investigated.
- The sign-in page logs a hydration warning when the on-screen keyboard is on (the keyboard
  reads local storage only on the client).

## Server needs for later slices

- A per-person preferences store (pane sizes, theme) to follow people across browsers.
- A notifications feed: the bar has no bell because no notification feature exists yet.
