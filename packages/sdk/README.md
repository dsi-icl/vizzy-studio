# Vizzy SDK

From the repository root run `bun packages/sdk/playground.ts packages/sdk/example/project/screen.tsx` with Bun 1.4.4. Open the printed loopback URL. Choose one screen, a 2×2 wall or a 3×3 wall. Edit the JSON for public state and function responses, then reload. Dispatches appear in the log.

Pass a trusted local TSX entry to preview your own code. The preview uses a local Bun build and simulated responses. It does not start a backend, claim leases, fetch live transactions or enforce the Studio compiler's import rules.

To run the example in Studio, copy the contents of `example/` into a project workspace, retaining both `project/screen.tsx` and `server/index.ts`. Studio injects `@vizzy/sdk`. An administrator can enable the Bitcoin feed in the Code tab. Commit the source, choose **Review and publish** in Stages and launch on a wall.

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
