# Testing and observing programmable presentations

> Historical implementation notes. For current source branches, test fixtures and named inputs, use the [workspace guide](WORKSPACE_STAGING.md). Application-specific examples and installers have been retired.

## Studio

Select a server file in Code. Open the draft or committed preview and choose **Run test**. See [live editing](STUDIO_LIVE.md). Each run starts a fresh isolated guest. It uses only the supplied sample and immutable artifact. No live backend, feed connection, task lease, project record or command queue is used.

For the [Pulse example](../packages/sdk/README.md#try-the-pulse-presentation), select server/index.ts and use this sample.

```json
{
    "input": { "commands": [{ "entry": "controller/Project", "input": "vote" }] },
    "state": {},
    "records": [
        { "scope": "project", "name": "pulse", "key": "total", "version": "v1", "value": 3 }
    ]
}
```

Expect four votes in the public result and a proposed change against v1. No data is saved. To reproduce a second step, supply its starting state and records manually. For tasks, input extends the job event and only project records are supplied. Functions receive input, state and the tasks object. This tool executes a single step without breakpoints or a debugger port. It does not validate a storage transaction.

## Console

Open Code → Runtime. Project editors see the latest 32 invocations with console output or exceptions across gateways. The panel polls every five seconds. Each invocation captures up to eight lines, each with up to 384 characters of message text. Logs arrive with the invocation response. A timed out or killed guest can lose buffered output. Diagnostic writes are best effort, independent of the checkpoint transaction. A log entry cannot prove that a write committed.

The host retains the entry path, target, artifact digest, time, bounded console text, exception message and first mapped project location. Raw stacks and automatic input or state dumps are excluded. Project code can still log confidential values explicitly. **Do not print secrets, personal information or private state.** Only the last hour is displayed. MongoDB TTL cleanup removes inactive journals after an hour of inactivity. Active journals rotate by count, so hidden entries can remain stored longer. Dry runs return their own output without writing the shared journal.

New builds include server source mappings without source text. Read locations against the matching artifact revision. Browser frame exceptions in the local playground are separate from the server console. Old builds have no mappings. If a map or stack is unavailable, the console can show only the message.

## Rollout and checks

Update execution agents and recycle their warm guests before relying on log capture. The optional trace request uses the existing guest channel. A legacy agent can still treat a console line as a protocol response. Update gateways following [Phase 13](PHASE_13.md). Rebuild and pin new releases to get mappings. The SDK testing export is local until a package is published.

- Run `bun apps/web/tools/sdk-playground.ts` with Playwright Chromium installed for the mock and simulated walls.
- Run `bun --no-env-file --conditions=production apps/web/tools/workspace-continuity.ts --crash` on Linux with VIZZY_TEST_MONGO pointing to a disposable replica set. The test checks identical builds, imported source locations, isolated fixtures, task results, console visibility, timeout and takeover.
- With a freshly seeded disposable UI database and the Linux gateway running, set TEST_WORKSPACE_RUNNER to 1 and run `bun run test:e2e --project=chromium workspace-debug.spec.ts`. This adds a diagnostic entry to the convergence fixture. Reseed before other tests that require a clean project.
