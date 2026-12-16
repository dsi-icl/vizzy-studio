# Vizzy SDK

After 0.8.1 is published, install it with `npm install --save-dev --save-exact @dsi-icl/vizzy-sdk@0.8.1` or `bun add -d --exact @dsi-icl/vizzy-sdk@0.8.1`. Install Vite in the host project for the preview plugin. Both the Vite plugin and standalone commands need Bun on PATH. The [release guide](https://github.com/dsi-icl/vizzy-studio/blob/main/docs/SDK_RELEASE.md) covers npm provenance and the GitHub Packages mirror.

Open **Clone repository** in Studio and copy the command. The [first clone](../../docs/WORKSPACE_STAGING.md#first-clone) of an untouched project creates a Vite workspace with this SDK and a Welcome element. Run `bun install` and `bun run dev` in the clone. To import an existing application instead, push it before any clone, fetch or `git ls-remote`.

A Vizzy-generated workspace points to the versioned SDK archive on the installation that created it. Keep that host running during installation. Bun 1.4.5 and Node 26 are the tested toolchain. A registry release is unnecessary for a first clone. For contributors running the full server see [local setup](../../docs/DEVELOPMENT.md).

## Workspace layout

Paths are relative to the root of the Git branch pushed to Vizzy. Studio discovers entry points by filename. Configure schedules in Studio. No `vizzy.json` is needed.

| Path                                        | Purpose                                           |
| ------------------------------------------- | ------------------------------------------------- |
| `project/screen.tsx`                        | Project application rendered on each wall screen  |
| `project/controller.tsx`                    | Optional project controller UI                    |
| `server/services/Prices.ts`                 | Project service independent of a specific wall    |
| `server/index.ts`                           | Project backend handling commands and feeds       |
| `elements/Chart.tsx`                        | Reusable element for an editor slide              |
| `slides/Map.tsx` or `slides/Map/screen.tsx` | Programmable slide named Map                      |
| `slides/Map/controller.tsx`                 | Controller for the Map slide                      |
| `server/functions/lookup.ts`                | Function invoked with `call('lookup', input)`     |
| `tasks/refresh.ts`                          | Task scheduled in Studio                          |
| `shared/`                                   | Shared modules imported by relative path          |
| `assets/`                                   | UTF-8 data read with `asset()` or `assetChunks()` |
| `vendor/`                                   | Prebundled browser libraries                      |

Use only the entries you need. Named entries start with a letter and may contain ASCII letters, digits, underscores and hyphens. Studio also accepts `Name/index.ts` or `Name/index.tsx` in the named element, slide, function and task directories. Define each kind and name once.

## Live editing and navigation

In a project or slide controller, import `presentation` from `@dsi-icl/vizzy-sdk`. Use the host's capabilities to show navigation only where it is available.

```ts
const state = await presentation.snapshot();
if (state.canNavigate) await presentation.next();
```

`previous()` and `goTo(id)` use the same controller channel. A receipt confirms a request. Use `presentation.onChange(callback)` to follow applied transitions. The Vite playground and Studio simulate navigation. On a wall bound to a live editor, Studio retains navigation. Use `dispatch` for application commands and `subscribe` for resulting state. Portal tokens stay with the host.

The wall host normally signals readiness after two animation frames. Call `waitUntilReady(promise)` synchronously while mounting to defer a live replacement until the first usable frame. The old frame stays visible while the promise is pending. Other ready screens switch after at most 4.2 seconds of coordination. Keep streaming optional detail after readiness.

Studio's optional continuous backend can mirror published public service values, replay fixed snapshots or run draft services with administrator-approved inputs. It shares one preview per project branch, with separate backend state per wall. Scheduled tasks stay off. A release review remains a one-shot preview.

### Visibility and transparency

Programmable elements can overlay graphics or video with transparent CSS and alpha-enabled canvases. Each element is clipped to its own frame. A wall may mount it shortly before it enters a screen and unload it after it leaves.

```ts
import { onVisibilityChange, onPresentationFrame } from '@dsi-icl/vizzy-sdk';

const stopVisibility = onVisibilityChange(({ phase, pose, tile }) => {
    // phase is active, preloading or suspended. Geometry is optional outside a tiled element.
});
const stopFrames = onPresentationFrame((now) => drawAtServerTime(now));
```

Both functions return cleanup callbacks. Geometry uses wall pixels, centre coordinates, signed scale factors and clockwise rotation in degrees. SDK animation pauses during suspension. A resumed subscription sees the latest public state. Reconstruct after a remount using shared time and the backend. Use the visibility callback to pause custom loops.

### Controller image zoom

```ts
const state = await presentation.snapshot();
if (state.canZoom && state.images.length) {
    await presentation.zoomImage(state.images[0].id, {
        scale: 2,
        centerX: 0.5,
        centerY: 0.5,
        final: true
    });
}
```

A Gallery controller with a Portal grant can request zoom on a visible image in the current slide. Scale ranges from 0.75 to 22. Coordinates are normalized relative to the original image. Send `final: false` for intermediate gestures and a final request on release. The returned ID acknowledges the request. Check `canZoom` first. Studio simulation, Vite, live editing and device-only controllers have no Portal zoom grant.

## Local preview

### Existing Vite application

Install the SDK in the host app. For a local package, run `bun pm pack` inside `packages/sdk`, then `bun add -d /path/to/dsi-icl-vizzy-sdk-0.8.1.tgz` from the Vite project. The generated project keeps its Vite setup at the branch root. Keep host-only dependencies out of programmable entry points. Add the plugin to the existing Vite configuration.

```ts
import { vizzy } from '@dsi-icl/vizzy-sdk/vite';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [vizzy()]
});
```

Start the usual Vite dev server and open its base URL. With a base of `/demo/`, the playground opens at `/demo/` and the tile route is `/demo/wall`. Use localhost or a loopback IP. The plugin adds development middleware and uses Vite's existing file watcher and hot update channel. It starts no additional HTTP listener. When HMR is off the preview polls for changes.

- `root` defaults to Vite's root. Set it to the directory containing the workspace folders above.
- `entry` defaults to `project/screen.tsx`. Use forward slashes relative to the workspace.
- The SDK detects backend, service, function and task entries automatically. Set `simulate: false` or pass `--mock` to the CLI for mock responses.
- Set `shell: false` to preserve an existing Vite homepage. The shared shell remains available at `__vizzy/` under the Vite base.
- `bun` optionally specifies the Bun executable. Vite can run on Node. Each changed revision compiles in a short-lived Bun process. Tested with Bun 1.4.5.

### Without Vite

In a tooling directory with the SDK installed, run `bunx vizzy-playground ../presentation/project/screen.tsx --simulate`. To try the built-in example from the Vizzy repository root, run `bun packages/sdk/playground.ts packages/sdk/example/project/screen.tsx`. The CLI prints its own loopback URL.

### Preview routes

| Path under the base URL                | Behaviour                                                            |
| -------------------------------------- | -------------------------------------------------------------------- |
| `/`                                    | Shared wall grid, controller preview, task runner and recorded feeds |
| `/wall?w=lab&c=2&r=1&columns=3&rows=2` | One full-window tile with zero-based column and row                  |
| `/controller?w=lab&l=gallery`          | One controller, suitable for embedding                               |
| `/__vizzy/`                            | Alternate shell URL, also available when the host owns its homepage  |

Use the same `w` for all windows on a simulated wall. It defaults to `preview`. The shell's links carry the selected layout and entry. When opening a tile directly supply the full dimensions so every tile has the same projection. `entry=slide/Map` selects the Map slide and its controller. If the slide has no controller, the project controller handles commands. Commands identify their actual entry, including those sent from screens.

The Vite plugin and CLI hold per-wall simulation snapshots in memory. Browser frames run project logic and submit updates against the current revision. Concurrent updates may replay a local tick. Keep test code deterministic and side effects mocked. This is a loopback developer tool for trusted projects. No production credentials are required. Up to 64 simulated walls and 2 MB per submitted snapshot are supported. Rebuild resets the current wall. Source edits reset all simulated walls.

### Using the preview

Choose one screen, 2×2, 3×2 or 3×3. For 16×4 choose one tile at a time. When a matching controller exists, select one or two instances. Both instances share the same simulated wall. Editing a file rebuilds the preview and resets local state. Reapply commands, recorded feeds and ticks as needed.

The local compiler uses the same virtual import resolver, JSX settings, browser entry wrapper and injected SDK as Studio. Use relative modules in the workspace directories above and `@dsi-icl/vizzy-sdk`. Arbitrary npm imports from the Vite host are unavailable inside presentation code. Preview trusted workspaces only. Local simulation runs inside a browser frame and does not exercise production leases, live feeds, server isolation or release validation. Push to the Git URL shown in Code, check the linked stage and source hash, then review and publish from Stages.

- Import `h` for JSX and export a render function with `defineElement`.
- Use `call(name, input)` for server functions and `dispatch(input)` for backend commands. Acknowledgement means queued.

### Live state, events and cues

Use SDK 0.4 or later. Rebuild and publish a new release for the new exports. Already published code keeps its bundled SDK.

```ts
import { subscribe, subscribeEvents, subscribeCue } from '@dsi-icl/vizzy-sdk';

const stop = subscribe<number>('votes', (votes) => {
    counter.textContent = String(votes ?? 0);
});
const stopEvents = subscribeEvents<string>('recent', (message, { gap }) => {
    if (gap) clearHistory();
    appendMessage(message);
});
const stopCue = subscribeCue<string>('scene', (name, { lateBy }) => {
    playScene(name, lateBy);
});
// On teardown call stop(), stopEvents() and stopCue().
```

The backend might return the following checkpoint. Keep the history short and store the event counter in the checkpoint so it survives takeover.

```ts
return {
    privateCounter: sequence,
    public: {
        votes: 42,
        recent: [...recent, { sequence, value: 'vote' }].slice(-32),
        scene: { effectiveAt, value: 'results' }
    }
};
```

- `subscribe(field, callback)` replays the latest available value and suppresses unchanged values. Use `'*'` for the complete public projection. Missing fields read as null. A live subscription waits for a checkpoint and retains the last value through a temporary outage. Release preview has no live backend.
- A field name filters callbacks. Every authorized playback client receives the complete public projection. Keep anything private outside `public`. No frame opens a socket or needs a grant of its own.
- `subscribeEvents` reads a bounded array in ascending sequence order, ignoring repeats within a launch. Late joiners replay the retained window. A gap after the first observed event sets `gap`. Keep authoritative totals in ordinary fields. Intermediate checkpoints may be skipped, and remounting starts fresh.
- `subscribeCue` schedules one pending cue per subscription. Set `effectiveAt` to a future Unix timestamp in milliseconds, allowing for backend ticks and delivery time. A replacement or null cancels the previous timer. Late arrivals fire immediately with `lateBy` in milliseconds. Wall and controller frames receive periodic clock corrections over the private port even when public state is unchanged. Local preview uses local time. Browser scheduling cannot guarantee frame accuracy.
- Production uses the existing Vizzy bus. Vite uses the shared preview session and its existing synchronization loop. Test the release separately for actual permissions, clock behavior and failover.

### One-off reads and commands

- Use `publicState()` to read the backend's latest `public` field. It returns null when no live state is available. Keep private fields outside that projection.
- Read optional named inputs from `event.feeds[name]?.messages`. Newest first, each entry contains a sequence and untyped JSON data. Validate and deduplicate in the application. Snapshots can repeat, miss messages or be stale.

## Retrying commands and scheduled work

Pass an optional second argument to `dispatch(input, key)`. Reuse the same key and JSON payload when retrying a lost acknowledgement. The live gateway remembers the last 128 keyed requests per wall and release, scoped by entry. Acknowledgement means queued. The local simulator keeps the same 128-entry window per wall until reset.

A task receives `job.run` for the schedule and `job.operation` for one invocation. The operation survives continuations and retries. Return `{ continueWith: cursor, progress: 50 }` to resume with that cursor on a later step. Progress is an optional integer percentage. A final return becomes the last result. Keep side effects retry-safe. A cancelled task loses its cursor and retains its previously committed records. A restart gets a fresh operation.

## Persistent records

A backend receives `event.store` and a scheduled task receives `job.store`. The default scope is the project, shared across releases and stages. A backend can use `'wall'` for the current wall. The example below saves the last destination per wall.

```ts
import type { BackendEvent } from '@dsi-icl/vizzy-sdk';

export default function backend(state: unknown, event: BackendEvent) {
    const views = event.store.collection<{ slide: string }>('views', 'wall');
    const last = views.get('destination');
    if (event.slide && event.slide !== last?.value.slide) {
        views.set('destination', { slide: event.slide }, last?.version ?? null);
    }
    return state;
}
```

Use a collection name of up to 48 letters, digits, underscores or hyphens beginning with a letter. Keys are 1–128 characters. Values must be JSON. Reads return a snapshot. Pass the version from `get` to `set` or `delete`, or pass `null` to insert. Each can stage one change per key per invocation. A mismatched version returns false. A true result means the change is staged. The host commits it with the checkpoint after the function returns. Concurrent updates may cause a fresh invocation. Keep retries safe. Only put data intended for screens in the returned `public` field.

The package is available in the repository. No registry release is required for Studio.

## Local simulation

The simulator runs when a backend, function or task is present. Reloading a tab reconnects it to the current wall state.

Use `@dsi-icl/vizzy-sdk/testing` in local tests outside your project source tree. The playground discovers `server/index.ts`, functions under `server/functions/` and tasks under `tasks/` under the project root. Tasks run on demand.

```ts
import { createSimulation } from '@dsi-icl/vizzy-sdk/testing';

const sim = createSimulation({
    backend: (_, event) => ({ public: { value: event.feeds.ticker?.messages[0]?.data } })
});
await sim.tick({ feeds: { ticker: { messages: [{ sequence: 1, data: 42 }], updated: 1 } } });
console.log(sim.publicState());
```

Simulation executes serially in memory. Use Linux integration tests for concurrent writes, quotas, leases, continuations and crash recovery.

## Browser libraries, assets and recorded feeds

In your developer checkout install the exact third-party dependency versions you want and retain your lockfile. Create a bridge file that exports only the browser functions the application needs. For example, `export {geoMercator, geoPath} from 'd3-geo'`. Run `bunx vizzy-vendor bridge.js ../presentation geography` to write `vendor/geography.js` in the presentation. Review the generated file and its printed digest, include the appropriate licenses, then commit it. Import it with a relative path from the screen. The SDK does not run an installer in a published project. The vendor tool requires one self-contained browser ESM output. Native modules, external chunks, workers and browser requests for more code are outside this workflow.

Studio's **Assets** tab manages uploaded media separately from Git. Project editors can move an upload to a virtual folder such as `Season/Summer`. Select a parent folder to include its subfolders. Clear the destination to return an item to Unfiled. Folders exist while they contain items. Moving an upload leaves its ID and file URL unchanged. Shared public assets are outside project folders.

Uploads do not appear in Git. Committing a file under `assets/` does not create a library item. Nested paths here belong to the source revision. See the [media and release guide](../../docs/WORKSPACE_MEDIA.md) for the distinction between the two sources.

### One asset API (SDK 0.5)

Use **Code → Linked media** to link a project upload to a stable name on the selected branch. Enter `branding/logo` to expose `library/branding/logo`. Click a path to copy its SDK reference. The same panel lists repository files under `assets/`. Only project uploads you explicitly link are available. All browser programs in the release can read them.

```tsx
import { asset, Asset, defineElement, h } from '@dsi-icl/vizzy-sdk';

export default defineElement(async () => {
    const logo = await asset('library/branding/logo');
    const stats = await (await asset('assets/stats.json')).json<{ count: number }>();
    return (
        <main>
            <Asset src={logo.path} alt="Logo" style="width:240px" />
            <strong>{stats.count}</strong>
        </main>
    );
});
```

`await asset(path)` requests metadata only. It returns an immutable descriptor with `source`, `path`, `name`, `version`, `mimeType`, byte `size` and read-only `variants`. When available it includes `id`, `width`, `height`, `aspectRatio`, `blurhash`, video `duration` (seconds), `poster` and deep-zoom `tiles` metadata. Video poster sizes live under `poster.variants`. Git assets have no generated variants.

```ts
const logo = await asset('library/branding/logo');
for (const v of logo.variants) console.log(v.width, v.height, v.mimeType, v.size);
const automatic = await logo.url();
const preferred = await logo.url({ width: 1200 });
const original = await logo.url({ original: true });
const exact = logo.variants.find((v) => v.width === 800);
if (exact) image.src = await exact.url();
```

Width is in physical pixels. The selector takes the first size meeting the request or the largest available. With no variants it returns the original. The default target uses the frame viewport and device pixel ratio. The JSX image helper measures its own rendered size. For a custom canvas or transformed wall, pass the effective width explicitly.

URL methods are asynchronous. They return frame-local Blob URLs cached by path, version and rendition. Call `logo.revoke()` after all uses of its URLs have finished. Use `text()`, `json<T>()`, `arrayBuffer()` or `chunks()` on the descriptor for the original bytes. `assetChunks(path)` is also available. Blob URLs need the complete selected file in the browser. Use incremental reads for large data. Native video seeking over the network is outside this helper.

For deep-zoom uploads, request only the tiles your view needs. Zoom runs from 0 to `maxZoom` (full resolution). Coordinates start at the top left, with x increasing right and y down. Use `{ prefetch: true }` as the fourth argument for lower priority. The application controls viewport selection and releases decoded images.

```ts
const { tiles } = await asset('library/mural');
if (tiles) {
    const { columns, rows } = tiles.grid(0);
    const tile = await tiles.get(0, columns - 1, rows - 1); // WebP Blob
    const bitmap = await createImageBitmap(tile);
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
}
```

**Local preview.** Git files work immediately. For uploads, start the local preview, open **Code → Linked media → Prepare preview** in Studio, enter the loopback URL printed by Bun and choose **Open local preview**. Keep Studio open. Only connect a trusted local project. Reconnect after changing bindings. A fresh clone in a different project needs its own library links.

**Migration.** Replace `await asset(path)` in text consumers with `await (await asset(path)).text()`, or use `json()` for structured data. Update the SDK dependency and lockfile to 0.6.0 and rebuild. Existing published releases keep the embedded SDK they were built with.

**Workspace limits.** Up to 200 regular UTF-8 files are allowed. Ordinary source files and Studio edits are capped at 256,000 bytes per file. Git accepts up to 1,500,000 bytes per vendor bundle and 8,000,000 bytes per file under `assets/`. All non-asset files together must fit in 2,000,000 bytes. The tree must fit in 9,000,000 bytes. Library media remains outside Git.

In simulation mode, enter `{"sensor":[{"value":3},{"value":5}]}` under Recorded feeds and choose Replay feeds. Put oldest messages first. The backend sees the newest first with sequence numbers starting at one. Tick reuses the same snapshot. Replay repeats those numbers with a new update time, so test your app's deduplication. The simulator caps snapshots at 64 messages and 24576 encoded bytes per input. The preview does not open an upstream connection. Live input approval remains operator controlled.

## Binary data and random access

In the project asset library choose **Upload assets → Upload data files**. The project stores the original bytes under an opaque filename. Link the upload in Code as, for example, `library/terrain/vertices`. Replacing the binding takes effect on the next build and publication. Keep large datasets outside Git.

```ts
const data = await asset('library/terrain/vertices');
const header = await data.range(0, Math.min(data.size, 512));
```

SDK 0.6 exposes `range(start, end)` on originals, variants and posters, including Git files. The end byte is exclusive. Pass safe integers between zero and the representation size. Empty ranges return an empty ArrayBuffer. Reads over 16 MiB are rejected. Use `chunks()` for sequential access. Reuse a handle to share up to 16 recently requested blocks per representation within a frame. Overlapping reads share requests and return independent buffers. Failed blocks can be retried. The first range on a legacy preview provider may also read block zero to determine the stride.

Project data uploads use the existing 2 GiB Tus limit. They support chunk retries during an active upload. Temporary upload data and tokens are gateway-local, so route one upload to one gateway. A new browser session or gateway loss requires a fresh upload. Finalization streams the temporary file to configured object storage. The browser never receives S3 credentials. Studio indexes the completed file before publication.

## Wall projection

Project screens and programmable slide backgrounds receive a `ScreenContext` from the host when mounted. The top-left screen is (0, 0). Columns increase to the right and rows increase downwards. Use the configured logical pixel dimensions for alignment, even when the browser scales a preview.

```ts
import { defineElement } from '@dsi-icl/vizzy-sdk';

export default defineElement(({ col = 0, row = 0, layout }) => {
    if (!layout) return;
    const { columns, rows, screenWidth, screenHeight } = layout;
    const wallWidth = columns * screenWidth;
    const wallHeight = rows * screenHeight;
    const canvas = document.createElement('canvas');
    canvas.width = screenWidth;
    canvas.height = screenHeight;
    canvas.style.cssText = 'display:block;width:100vw;height:100vh';
    const g = canvas.getContext('2d')!;
    g.translate(-col * screenWidth, -row * screenHeight);
    g.fillStyle = 'teal';
    g.fillRect(wallWidth / 2 - 100, wallHeight / 2 - 100, 200, 200);
    return canvas;
});
```

The [Wall Coordinates seed](../../tooling/development/coordinates/project/screen.tsx) labels each tile and draws shared rings. For off-axis 3D rendering you also need physical panel poses and the viewer position. The SDK grid describes logical pixels only.

The Vite playground reads the outer URL, for example `/wall?w=lab&columns=2&rows=2&c=1&r=1`, and injects the same context into the screen. Inside a program, `location.search` belongs to the host iframe. Use the context for geometry. The playground simulates 1920 by 1080 tiles. Studio's screen selector uses the selected stage layout and displays one-based labels.

Geometry fields are optional. Controllers do not have a screen position. Studio's standalone element preview can also omit it. For elements, use `onVisibilityChange` for the tile and layer pose when provided. The editor still and release overview can represent the whole stage as one scaled screen. Select a physical screen in review to check individual panel framing.

## Presentation time

Call `serverNow()` inside a render loop for an estimated server timestamp in milliseconds. Each iframe reads the estimate synchronously. The host samples the bus and sends clock corrections separately from application state. A render loop therefore needs no wildcard state subscription. The initial value falls back to local time until the first sample arrives. The playground also uses local time.

For a deterministic motion, send a start time, duration, start and destination once. Evaluate the curve at display time on each screen. A late subscriber needs the full current segment. When interrupting a curve, sample the previous segment at the new event time. Avoid accumulating local frame deltas.

For a force simulation, publish timestamped state snapshots from one backend owner per wall. Interpolate between adjacent samples at a common delayed presentation time. Reset the buffer on generation changes and request a fresh snapshot after gaps. This is application guidance. The SDK does not run a physics engine or guarantee frame lock.

A backend tick receives `event.now` in epoch milliseconds. Use it to stamp simulation samples. Playground ticks and debug invocations can override it with a fixed value for repeatable tests. Keep a bounded history for clients to interpolate with `serverNow()`.

## Synchronised motion

Use the same server timestamp on every screen. Supply the cue's effective time in epoch milliseconds, including for late joiners. The SDK uses the host clock and browser animation timestamp and requires no extra socket.

```ts
import { onPresentationFrame, timelineProgress } from '@dsi-icl/vizzy-sdk';

export function move(element: HTMLElement, effectiveAt: number) {
    return onPresentationFrame((now) => {
        const progress = timelineProgress(effectiveAt, 1500, now);
        element.style.transform = `translateX(${progress * 480}px)`;
    });
}
```

Call the returned stop function before replacing a cue or removing the element. A persistent background can keep its subscription across slide changes. For simulations interpolate between shared, timestamped snapshots. Do not integrate per-screen frame counts. Local preview uses the local clock until the host supplies an offset. Browser callbacks cannot guarantee simultaneous physical refresh.

## Independent Bun projects

Copy `setup.mjs` into the project root, ignore `.vizzy-sdk/` and depend on `"@dsi-icl/vizzy-sdk": "link:./.vizzy-sdk"`. Run `bun setup.mjs` before the first install. Commit the lockfile. Subsequent setups verify the local copy. The default source is the matching SDK release tag on GitHub. Before that tag exists, use a local tarball or Vizzy origin. Set `VIZZY_SDK_SOURCE` to a Vizzy origin or a local SDK tarball for an offline SDK install. All sources must match the same package and content hashes. Update the revision, file list and pins together when adopting a new release.

## Persistent services in SDK 0.7

Create `server/services/Prices.ts`. The host calls its default export as a bounded reducer. Return JSON. The entire result is the next private checkpoint and only `public` reaches presentation backends. Use approved project inputs. Keep checkpoints small enough for the guest response budget (64,012 bytes including framing).

```ts
import type { ServiceEvent } from '@dsi-icl/vizzy-sdk';

export default function prices(state: { last?: number }, event: ServiceEvent) {
    const last = event.feeds.prices?.updated || state.last || 0;
    return { last, public: { last } };
}
```

In `server/index.ts` read `event.services?.Prices`. Handle missing values during startup, incompatibility or disablement. Service inputs are rolling snapshots. Deduplicate by provider identifiers. A service can receive a start event with a nonempty checkpoint after ownership changes. Keep per-wall commands and camera state in the wall backend.

In Runtime open **Tasks and feeds**, select the mode and contract version, save, rebuild, pin, and publish on the default stage. Disabled is the default. On demand follows any Gallery or signage binding for this project. Always running continues without a wall. Only the published default stage supplies service code. Git pushes, draft previews and publication on other stages never activate it. Bump the version for incompatible state. Changing version starts with empty state after the first successful tick. Older walls only consume matching versions.

Local Vite simulation runs discovered services before each backend tick with fixture feeds. In tests use `simulation.service('Prices', event)` to advance it without a wall. Production activation, leases and provider connections require Vizzy.

Use `timelineProgress(at, duration, serverNow(), coastMs)` with `interpolate(from, to, progress)` to sample the same motion on every screen. The default clamps at the target. A positive coast allows bounded overshoot while velocity decays to zero. Use zero for cuts, pauses and constrained coordinates.

## Keeping an entry stable across renames

New Studio slide and element templates start with `// @vizzy-id OriginalName`. Keep this first line when moving the file or renaming its directory. Existing projects can add the marker with the current entry name before moving it. A paired slide controller follows the slide identity. Change the marker when copying a component to create a distinct entry. IDs are unique within each kind. The build rejects duplicates. Files without the marker keep their path-derived names. Previously pinned releases stay immutable. Local preview supports stable IDs starting in SDK 0.8.1. SDK 0.8.0 derives names from paths.
