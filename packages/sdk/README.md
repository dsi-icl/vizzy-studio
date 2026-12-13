# Vizzy SDK

From the repository root run `bun packages/sdk/playground.ts packages/sdk/example/project/screen.tsx` with Bun 1.4.4. Open the printed loopback URL. Choose one screen, a 2×2 wall or a 3×3 wall. Edit the JSON for public state and function responses, then reload. Dispatches appear in the log.

Pass a trusted local TSX entry to preview your own code. The preview uses a local Bun build and simulated responses. It does not start a backend, claim leases, fetch live transactions or enforce the Studio compiler's import rules.

To run the example in Studio, copy the contents of `example/` into a project workspace, retaining both `project/screen.tsx` and `server/index.ts`. Studio injects `@vizzy/sdk`. An administrator can enable the Bitcoin feed in the Code tab. Build, pin, publish and launch on a wall.

- Import `h` for JSX and export a render function with `defineElement`.
- Use `call(name, input)` for server functions and `dispatch(input)` for backend commands. Acknowledgement means queued.
- Use `publicState()` to read the backend's latest `public` field. It returns null when no live state is available. Keep private fields outside that projection.
- Check `event.feeds.bitcoin` for an optional recent snapshot. Data may be stale or incomplete.

The package is available in the repository. No registry release is required for Studio.
