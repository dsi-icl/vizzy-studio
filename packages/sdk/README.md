# Vizzy SDK

## Workspace layout

Paths are relative to the root of the Git branch pushed to Vizzy. Studio discovers entry points by filename. Configure schedules in Studio. No `vizzy.json` is needed.

| Path                                        | Purpose                                           |
| ------------------------------------------- | ------------------------------------------------- |
| `project/screen.tsx`                        | Project application rendered on each wall screen  |
| `project/controller.tsx`                    | Optional project controller UI                    |
| `server/index.ts`                           | Project backend handling commands and feeds       |
| `elements/Chart.tsx`                        | Reusable element for an editor slide              |
| `slides/Map.tsx` or `slides/Map/screen.tsx` | Programmable slide named Map                      |
| `slides/Map/controller.tsx`                 | Controller for the Map slide                      |
| `server/functions/lookup.ts`                | Function invoked with `call('lookup', input)`     |
| `tasks/refresh.ts`                          | Task scheduled in Studio                          |
| `shared/`                                   | Shared modules imported by relative path          |
| `assets/`                                   | UTF-8 data read with `asset()` or `assetChunks()` |
| `vendor/`                                   | Prebundled browser libraries                      |

Use only the entries you need. Named entries start with a letter and may contain ASCII letters, digits, underscores and hyphens. Studio also accepts `Name/index.ts` or `Name/index.tsx` in the named element, slide, function and task directories. Define each kind and name once. Use the flat function and task paths above for local simulation.

## Local preview

The SDK ships `vizzy-playground` as a standalone Bun CLI. It builds the entry with Bun and serves the wall layout and one optional controller in browser frames. There is no Vite plugin or second simultaneous controller preview. The controller UI itself belongs in the project.

From the repository root run `bun packages/sdk/playground.ts packages/sdk/example/project/screen.tsx` with Bun 1.4.4. Open the printed loopback URL. Choose one screen, a 2×2, 3×2 or 3×3 wall. For a 16×4 wall, choose one tile at a time to avoid starting 64 frames. Edit the JSON for public state and function responses, then reload. Dispatches appear in the log. A sibling project/controller.tsx opens next to the screens and shares the simulated service. Saving a source file in project, shared, vendor, assets, elements, slides, server or tasks restarts the preview, including local backend state. This is a clean rebuild, so use manual Tick and commands to replay an interaction.

Install a packed SDK with `bun add -d ./vizzy-sdk-0.2.1.tgz` in a separate tooling directory, then run `bunx vizzy-playground ../presentation/project/screen.tsx --simulate` for a sibling checkout named `presentation`. Keep dependencies and tooling outside your Vizzy source tree. Use relative source imports and @vizzy/sdk for deployable code. Local npm resolution alone cannot establish release compatibility. Use the Code tab Git URL as a separate remote, push the source branch, then check the linked stage and source hash in release review.

Pass a trusted local TSX entry to preview your own code. The default preview uses a local Bun build and mock responses. The optional simulation below runs project logic inside a separate sandboxed browser frame. Use trusted code locally. Neither mode claims leases, connects to live inputs or enforces the Studio compiler’s import rules.

Push your own project to the Git URL shown in Code. Studio injects @vizzy/sdk at build time. Review and publish from Stages.

- Import `h` for JSX and export a render function with `defineElement`.
- Use `call(name, input)` for server functions and `dispatch(input)` for backend commands. Acknowledgement means queued.
- Use `publicState()` to read the backend's latest `public` field. It returns null when no live state is available. Keep private fields outside that projection.
- Read optional named inputs from `event.feeds[name]?.messages`. Newest first, each entry contains a sequence and untyped JSON data. Validate and deduplicate in the application. Snapshots can repeat, miss messages or be stale.

## Retrying commands and scheduled work

Pass an optional second argument to `dispatch(input, key)`. Reuse the same key and JSON payload when retrying a lost acknowledgement. The live gateway remembers the last 128 keyed requests per wall and release, scoped by entry. Acknowledgement means queued. Local simulation does not reproduce that receipt window.

A task receives `job.run` for the schedule and `job.operation` for one invocation. The operation survives continuations and retries. Return `{ continueWith: cursor, progress: 50 }` to resume with that cursor on a later step. Progress is an optional integer percentage. A final return becomes the last result. Keep side effects retry-safe. A cancelled task loses its cursor and retains its previously committed records. A restart gets a fresh operation.

## Persistent records

A backend receives `event.store` and a scheduled task receives `job.store`. The default scope is the project, shared across releases and stages. A backend can use `'wall'` for the current wall. The example below saves the last destination per wall.

```ts
import type { BackendEvent } from '@vizzy/sdk';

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

Pass `--simulate` to the playground with a project entry to exercise local functions, tasks and backend commands. Reloading resets the simulation.

Use `@vizzy/sdk/testing` in local tests outside your project source tree. The playground discovers `server/index.ts`, flat `server/functions/*.ts` and `tasks/*.ts` under the project root. Tasks run on demand.

```ts
import { createSimulation } from '@vizzy/sdk/testing';

const sim = createSimulation({
    backend: (_, event) => ({ public: { value: event.feeds.ticker?.messages[0]?.data } })
});
await sim.tick({ feeds: { ticker: { messages: [{ sequence: 1, data: 42 }], updated: 1 } } });
console.log(sim.publicState());
```

Simulation executes serially in memory. Use Linux integration tests for concurrent writes, quotas, leases, continuations and crash recovery.

## Browser libraries, assets and recorded feeds

In your developer checkout install the exact third-party dependency versions you want and retain your lockfile. Create a bridge file that exports only the browser functions the application needs. For example, `export {geoMercator, geoPath} from 'd3-geo'`. Run `bunx vizzy-vendor bridge.js ../presentation geography` to write `vendor/geography.js` in the presentation. Review the generated file and its printed digest, include the appropriate licenses, then commit it. Import it with a relative path from the screen. The SDK does not run an installer in a published project. The vendor tool requires one self-contained browser ESM output. Native modules, external chunks, workers and browser requests for more code are outside this workflow.

Use `await asset('assets/region.geojson')` in a screen, slide, element or controller to read UTF-8 from the reviewed or published revision. Use JSON.parse for structured data. The preview serves the same path from your local project. Every screen in the release can read these files. Keep secrets outside assets. Split data by region or time for on-demand reads and cache the parsed result. Up to 200 regular UTF-8 files are allowed. Ordinary source files and edits in Studio are capped at 256,000 bytes per file. Git accepts up to 1,500,000 bytes for a vendor/<name>.js bundle and 8,000,000 bytes per file under assets/. All non-asset files together must fit in 2,000,000 bytes. The entire tree must fit in 9,000,000 bytes. Use assetChunks(path) as an async iterator of Uint8Array values for incremental processing. A UTF-8 character can span two chunks. Use a streaming TextDecoder or let asset(path) assemble the text. New SDK clients need a gateway with chunk support. Existing published bundles retain their original asset API. WebGL shaders can use the same API. A large remotely streamed dataset or an external map tile service needs separate integration.

In simulation mode, enter `{"sensor":[{"value":3},{"value":5}]}` under Recorded feeds and choose Replay feeds. Put oldest messages first. The backend sees the newest first with sequence numbers starting at one. Tick reuses the same snapshot. Replay repeats those numbers with a new update time, so test your app's deduplication. The simulator caps snapshots at 64 messages and 24576 encoded bytes per input. The preview does not open an upstream connection. Live input approval remains operator controlled.
