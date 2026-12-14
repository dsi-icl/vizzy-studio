# Vizzy SDK

From the repository root run `bun packages/sdk/playground.ts packages/sdk/example/project/screen.tsx` with Bun 1.4.4. Open the printed loopback URL. Choose one screen, a 2×2, 3×2 or 3×3 wall. For a 16×4 wall, choose one tile at a time to avoid starting 64 frames. Edit the JSON for public state and function responses, then reload. Dispatches appear in the log. A sibling project/controller.tsx opens next to the screens and shares the simulated service. Saving a source file in project, shared, elements, slides, server or tasks restarts the preview, including local backend state. This is a clean rebuild, so use manual Tick and commands to replay an interaction.

Install a packed SDK with `bun add -d ./vizzy-sdk-0.1.0.tgz` in your application, then run `bunx vizzy-playground project/screen.tsx --simulate`. Keep dependencies and tooling outside your Vizzy source tree. Use relative source imports and @vizzy/sdk for deployable code. Local npm resolution alone cannot establish release compatibility. Use the Code tab Git URL as a separate remote, push the source branch, then check the linked stage and source hash in release review.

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
