# Vizzy SDK

From the repository root run `bun packages/sdk/playground.ts packages/sdk/example/project/screen.tsx` with Bun 1.4.4. Open the printed loopback URL. Choose one screen, a 2×2 wall or a 3×3 wall. Edit the JSON for public state and function responses, then reload. Dispatches appear in the log.

Pass a trusted local TSX entry to preview your own code. The default preview uses a local Bun build and mock responses. The optional simulation below runs project logic inside a separate sandboxed browser frame. Use trusted code locally. Neither mode claims leases, fetches live transactions or enforces the Studio compiler’s import rules.

To add a Bitcoin chart to an existing slide, use **Code → Bitcoin starter → Add Bitcoin starter**. This adds the element, controller and backend. For a standalone presentation, the separate `example/project/screen.tsx` displays a summary across the project. See [the authoring guide](../../docs/PHASE_15.md). Studio injects `@vizzy/sdk`. An administrator can enable the Bitcoin feed in the Code tab. Commit the source, choose **Review and publish** in Stages and launch on a wall.

- Import `h` for JSX and export a render function with `defineElement`.
- Use `call(name, input)` for server functions and `dispatch(input)` for backend commands. Acknowledgement means queued.
- Use `publicState()` to read the backend's latest `public` field. It returns null when no live state is available. Keep private fields outside that projection.
- Check `event.feeds.bitcoin` for an optional recent snapshot. Data may be stale or incomplete.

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

## Try the Pulse presentation

From the repository root run the following with Bun.

```sh
bun packages/sdk/playground.ts packages/sdk/pulse/project/screen.tsx --simulate
```

1. Open the loopback URL and choose a wall layout. Each screen reads the same tally.
2. Leave the command as the JSON string `"vote"` and select **Send command**. The backend stages a versioned write and logs the increment. The screens poll the public projection every two seconds.
3. Select **Next slide**. The existing screen frames receive a slide event. The backend receives the matching transition.
4. Select **Run Summary**. The task reads the tally and reports its result in the console. The top-left screen calls the Report function once a minute.
5. **Rebuild** and layout changes restart the simulation. Use **Tick** to run another backend step without input. To exercise the controller separately, pass `packages/sdk/pulse/project/controller.tsx` with the same flag. Each tab owns a separate simulation.

To launch in Studio, copy the contents of `pulse/` to the workspace root. Configure Summary for 60 seconds in Code, commit and build. Review and pin the release to the presentation, then launch it from the gallery. The project screen and controller use the Project entry points. The tally is shared across walls and releases in the project. A vote counts a command, with no voter identity or deduplication. Use a test project.

### Local tests

Import the testing helper in your own Bun tests. Keep the test files outside the workspace bundle. Studio supports the main SDK import for presentation code.

```ts
import { createSimulation } from '@vizzy/sdk/testing';
import backend from './server/index';
import Report from './server/functions/Report';
import Summary from './tasks/Summary';

const sim = createSimulation({ backend, functions: { Report }, tasks: { Summary } });
await sim.tick({ commands: [{ entry: 'controller/Project', input: 'vote' }] });
await sim.task('Summary');
if ((await sim.call('Report')) !== 1) throw Error('Unexpected tally');
```

The simulator runs serially in memory, applies versioned records after a successful step and exposes copies through `publicState()` and `snapshot()`. Pass mock feeds and slide transitions to `tick()`. The playground discovers `server/index.ts`, flat `server/functions/*.ts` and `tasks/*.ts` relative to the parent of the entry directory. Use explicit task runs. Lease expiry, quotas, storage size checks, task continuations, concurrent writers and rollback after a host crash require the Linux integration environment.
