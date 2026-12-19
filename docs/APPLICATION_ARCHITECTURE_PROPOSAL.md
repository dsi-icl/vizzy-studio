# Project workspaces and on-demand execution in Vizzy Studio

**Architecture draft · 13 December 2026 · baseline affdb02e**

See the [workspace staging guide](WORKSPACE_STAGING.md) for implemented behaviour. Project settings live in the versioned config collection. Source paths determine the entry points.

## Proposed direction

Every project can have a TypeScript workspace. Authors can edit it in Studio or use a local toolchain through Git. Vizzy builds a release that pairs code with presentation content. When an operator launches it from the gallery, Vizzy starts an isolated backend for that presentation and connects the wall and controller through the Portal SDK. An ordinary deck needs no runtime.

A project owns the code. Vizzy owns deployment, routing, lifecycle and access to platform services. Teams can use existing external systems through approved connections without deploying a separate website and realtime bus for every project.

See [Clustering, failover and project execution](CLUSTER_ARCHITECTURE_PROPOSAL.md) for the proposed ownership model, SDK guarantees, placement, recovery and migration plan.

**Default when idle:** no interactive backend. An explicitly approved task can run independently, using its own entry point and permissions. Browsing the gallery, opening the editor, fetching a thumbnail, pushing code or viewing a static preview never starts the production backend.

## What needs to work

Consider a transport observatory. An author connects a dataset once. A backend operation lists available dates. A worker builds a route index over several hours. A service consumes position updates continuously. An operator chooses a city, adjusts the time window and starts a simulation. One slide shows routes, another shows aggregate demand, and a second wall runs a different scenario using the same index. A tile joining halfway through must display the current simulation time. Closing the editor must leave the import and feed running. Stopping a presentation must release its simulation.

This is a proposed acceptance scenario. The [starter control](https://github.com/dsi-icl/do-starter-playground/blob/HEAD/apps/website/src/routes/control.tsx), [screen](https://github.com/dsi-icl/do-starter-playground/blob/HEAD/apps/website/src/routes/screen.tsx) and [bus](https://github.com/dsi-icl/do-starter-playground/blob/HEAD/apps/website/src/routes/bus.ts) already demonstrate operator input, per-screen drawing and state replay. The index, feed and simulation extend that example to test backend ownership and recovery.

## What Vizzy already provides

| Existing mechanism                                                                                          | Reuse                                                                        | Gap                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [Project functions](../apps/web/src/server/projects.fns.ts)                                                 | Authenticated requests, project permissions and input validation             | Apps need to declare operations without editing the core server for each one.                                                       |
| [Bus and wall bindings](BUS_PIPING.md)                                                                      | Peer roles, slide scope, device routing and hydration                        | A slide scope can disappear while work continues. The same slide can drive independent sessions on different walls.                 |
| [Media job repository](../apps/web/src/lib/jobs/repo.ts) and [job types](../apps/web/src/lib/jobs/types.ts) | MongoDB claims, leases, heartbeats, delayed retries and stalled job recovery | Claims currently filter by node and media job type. App work needs separate admission, placement, cancellation and resource limits. |
| [Server startup](../apps/web/src/server.ts)                                                                 | Existing media and signage lifecycles                                        | Startup runs on a web request. Continuous services need supervision across web restarts and periods without traffic.                |
| [Project document](../packages/db/src/documents.ts) and [wall route](../apps/web/src/routes/wall/index.tsx) | Existing custom-render projects remain usable                                | An external URL describes neither backend operations nor the state, resources and version a presentation needs.                     |

## One workspace, multiple stages

The current [project and commit documents](../packages/db/src/documents.ts) make stages part of the project and commits specific to one stage. Share source across stages, but let each published stage pin its own revision. A project can have a live exhibition on an older release while another stage tests new code.

| Object               | Identity and lifetime                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Workspace            | Project ID and branch. Mutable files, working edits and a last saved revision.                                                    |
| Source revision      | Immutable tree of file paths and content hashes, including a dependency lockfile when dependencies are supported.                 |
| Release              | Project ID, immutable stage commit, source revision, SDK and runtime versions, built artifact digests and requested capabilities. |
| Presentation session | Launch ID, wall ID, binding generation and release ID. Shared by all tiles and controllers for that launch.                       |
| Background run       | Independent run ID, pinned release, entry point, input revision, approved permissions and owner.                                  |
| Runtime data         | Explicit project, session or run storage. Stored separately from source, secrets and presentation history.                        |

### Authoring and Git

Offer an optional **Code** tab with a file tree, TypeScript diagnostics, SDK autocomplete, revision history, build results and logs. A starter workspace might contain the following files.

| Path                        | Purpose                                              |
| --------------------------- | ---------------------------------------------------- |
| `src/screen.tsx`            | Wall view or embeddable slide view                   |
| `src/control.tsx`           | Operator interface                                   |
| `src/server.ts`             | Session startup, typed server functions and shutdown |
| `src/tasks/index-routes.ts` | Independently executable task                        |
| `src/shared.ts`             | Shared schemas and domain types                      |

Treat the virtual filesystem as an editing interface over a single revision history. I recommend a project Git repository as the durable source history, with Studio holding unsaved changes in a working overlay. A hosted Git remote can follow later. Keep large datasets in project storage and credentials in managed connections. Expose a generated, read-only SDK to the editor and build environment. A local clone can use the same versioned types and a simulated host.

Studio saves against a known base revision. If a Git push advances the branch, preserve drafts and show merge conflicts before updating it. A push updates source only. Publishing selects an immutable stage snapshot and source commit together, builds isolated artifacts and promotes the pair only after validation. Content-only changes can reuse matching builds. Retain pinned source and artifacts through branch deletion and history rewrites. Rollback selects the earlier pair. A collaborator who can change code need not have permission to publish or enable recurring work.

### One SDK, two development environments

Publish one versioned TypeScript contract for project authors. Give the external playground and Studio the same project-facing API. Keep the host implementation private. Project code should move from a local checkout to Studio and production without changing imports or selecting a different SDK.

| Proposed distribution    | Audience                 | Responsibilities                                                                                                                                     |
| ------------------------ | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public SDK               | Project developers       | Screen, controller, server and task entry points, typed commands and events, settings schemas, lifecycle hooks and test fixtures                     |
| Public development tools | Local developers and CI  | Starter templates, local runner, browser playground, build validation and headless scenario tests                                                    |
| Studio Code tab          | Browser-based developers | Project file tree, TypeScript language service, diagnostics, Git changes, preview, server logs, task status and publishing                           |
| Private host adapters    | Vizzy maintainers        | Resolve the release and caller, implement Portal operations, supervise isolated execution, route events, enforce capabilities and manage persistence |

**Local workflow.** Clone a project or scaffold one from a template. A single development command starts the playground, simulated wall and controller, local project server and disposable task storage. Use the [starter playground](https://github.com/dsi-icl/do-starter-playground) as a reference. Let developers select a wall layout, open individual tiles or the entire wall, attach two controllers, advance a simulated clock, inspect events, replay inputs and interrupt a task. Provide deterministic fixtures and a headless mode for CI. No production account is needed for local fixtures.

**Studio workflow.** Embed the same playground interface beside a browser code editor such as Monaco. Source comes from the project workspace. Browser diagnostics use the exact SDK declarations pinned by the project. Run backend previews on an explicitly requested, short-lived development worker with separate storage and grants. Closing a preview releases that worker. Editing files alone starts no production process. Keep editing history separate from slide history as described in [Collaborative undo and redo](CLUSTER_ARCHITECTURE_PROPOSAL.md#collaborative-undo-and-redo).

**Compatibility.** Publish browser-safe and server-only entry points separately within the SDK. Generate the TypeScript declarations and runtime validators from the same versioned contract. The host supplies context at startup. A project can ask which capabilities are available, but the host authorizes each operation. The private host adapter is never bundled into project code. Reject incompatible releases before activation and display unsupported capabilities in preview.

**Acceptance test.** Use a single reference project with a map, operator controls, a server function and a scheduled refresh. Run the same commands and fixtures locally, in Studio preview and on a test cluster. Compare state transitions, permission failures and tile timing within defined tolerances. A simulator can imitate duplicate messages and reconnects. Test real lease loss, process isolation and GPU limits on the cluster.

### Launch and shutdown

The [binding service](../apps/web/src/server/bus/bus.binding.ts) serializes binds per wall. The [Portal bind endpoint](../apps/web/src/routes/api/portal/v1/bind.ts) also uses the gallery source to change slides. A check for `source === 'gallery'` alone would confuse navigation with activation.

1. **Launch.** An authorized gallery action creates a pending launch against a published release. Deduplicate retries by request ID. Resolve the wall, stage and release before scheduling work. Use a new generation for a replacement presentation.
2. **Prepare.** A supervisor starts one isolated backend for the launch if declared. Load prebuilt artifacts, supply scoped SDK access and await readiness with a deadline. Keep the previous presentation active. Avoid holding a wall's binding queue during a cold start.
3. **Activate.** Recheck that the pending launch still owns the generation and the wall remains eligible. Commit the binding and session association, then hydrate the tiles and controllers. Discard late completions from superseded launches. On failure, release the pending runtime and report the error to the operator.
4. **Navigate.** A slide change updates the existing scope and view context. Preserve the session and backend. A reconnecting tile receives the current snapshot. A second independent wall gets its own session even for an identical release.
5. **Stop.** Unbind, replacement or explicit stop revokes the old session, drains requests and terminates its process tree. Allow a bounded grace period for temporary device disconnection. Reconcile persisted active bindings after a supervisor restart. Revoke orphan leases so lost processes cannot keep publishing.

Opening Studio offers static previews and fixtures. An explicit developer run can use a separate temporary sandbox with test data. Signage and live editor binds would require their own activation policy before being allowed to launch production code.

## Proposed components

```text
Studio editor        Operator UI          Wall tiles
      |                   |                    |
      +------ Vizzy API and realtime bus ------+
                          |
          Application manager and gateway
            |              |               |
      Release records   Session state   Job and service records
            |              |               |
            +------ Application runtime ---+
                     |        |         |
                  Functions  Workers  Services
                     |        |         |
                  App data, artifacts and external systems
```

Vizzy owns identity, project membership, commits, wall bindings, session routing, resource budgets and operational status. Application teams own domain logic, data adapters, computations, visualization code and control semantics. The gateway resolves a session to its pinned release. A client cannot select a backend address or arbitrary function.

Keep the manager and gateway as modules of the existing web application initially. Run a separate supervisor and worker pool independently of HTTP traffic. Use MongoDB for durable coordination in the first design. Reassess a dedicated queue when measured contention, throughput or scheduling requirements justify it. Large outputs go to shared artifact storage accessible from every eligible worker and wall. Node-local media files need explicit staging or placement on the owning node.

### Build and execution boundaries

[Vite ModuleRunner](https://vite.dev/guide/api-environment-runtimes#modulerunner) can evaluate modules inside a target runtime. Use it for isolated development sessions when fast reloading is valuable. For a gallery launch, prefer a prebuilt server entry point and separate screen and controller bundles. Measure startup time before choosing how much runtime infrastructure to keep warm. Idle workers must hold no project state.

Project code runs outside the Vizzy web process. Treat dependency installation, build plugins, tests and previews as execution too. A separate build environment produces immutable artifacts without production permissions. The live runner receives a read-only release, temporary writable storage, bounded CPU, memory and process counts, and a narrow channel back to the host. Keep database access, host credentials and administrative interfaces outside the project runtime.

[Bubblewrap](https://github.com/containers/bubblewrap) is a candidate Linux isolation component. Its policy, host configuration and workload trust level determine its suitability. Evaluate whether a stronger boundary such as a microVM is needed for mutually untrusted authors. A runner interface should allow that choice to change without changing project source. Verify deployment compatibility on the intended Linux hosts before choosing a mechanism.

Browser execution needs its own boundary. Use host-rendered scene instructions for composable views where possible. For arbitrary DOM or WebGL code, consider a dedicated application origin with a restricted SDK bridge. A full-wall client can run there as a top-level page. Embedded arbitrary DOM may still require a sandboxed frame. This preserves separation while removing the need for authors to host a separate app. Decide which client capabilities are essential before promising iframe-free execution for every project.

### Portal API and injected SDK

Extend Portal with a versioned application contract. Preserve existing slide, bind and image operations for existing clients. The host injects a role-specific SDK at startup. Project authors import types and receive a context whose functions are backed by the same gateway checks as the public API.

| Caller          | Example SDK operations                                                           | Host responsibility                                                                |
| --------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Screen          | Read viewport and clock, subscribe to state, load an artifact                    | Limit reads to the active release, wall and session                                |
| Controller      | Invoke a declared command, navigate slides, observe progress                     | Validate operator rights and current binding                                       |
| Server function | Read session state, publish a change, call an approved connection, submit a task | Enforce project and session grants, deadlines and quotas                           |
| Background task | Read pinned inputs, checkpoint, report progress, publish a result                | Restrict access to the run and approved project resources without requiring a wall |

Today a [Portal bind](../apps/web/src/routes/api/portal/v1/bind.ts) validates the current slide scope. Preserve that check for navigation. Give the application session its own identity spanning slide scopes. The host refreshes the current slide context when the operator navigates. A replaced session loses its authority even if the same project is launched again. Background tasks use independent run identities. Never extend a wall token to keep a scheduled task alive.

For example, the controller calls a project-defined `selectCity` operation. The gateway routes it to the already running backend for this session. The handler loads the latest approved route index and publishes a camera target with an effective time. Every tile receives the same update. An unavailable backend returns a session status. A call from a stale controller cannot wake a stopped project.

### Server functions

Expose a small set of typed host operations through the existing TanStack server boundary. The release declares named functions such as `listDatasets`, `validateScenario` and `submitImport`. Generate client bindings from the release contract. Execute the handlers in the application's backend runtime. An approved connection can delegate domain work to an existing external service.

1. Resolve the actor, project, session and pinned release on the server. Check the action grant and, for an operator, the current wall binding and session.
2. Validate input against the release schema. Pass scoped identity, deadline, cancellation signal, trace ID and approved data handles to the handler. Keep connection credentials server-side.
3. Return a bounded, validated result or a typed error. Mutating requests carry an idempotency key. Store the accepted operation and its result or run ID so a retry after a disconnect can recover the original outcome.
4. For lengthy work, persist the job and return its ID immediately. Clients can reconnect and query status even if they missed every progress event. A request timeout must never be the lifetime of an accepted job.

Interactive commands such as camera movement travel through the realtime session path. Keep authorization and schema checks consistent across both transports. Coalesce replaceable camera updates. Preserve order and acknowledge consequential commands such as starting or stopping a simulation.

### Finite tasks, schedules and continuous services

| Workload         | Start and stop                                                                                          | Recovery                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Finite job       | Explicit submission or dependency completion. Ends in success, failure or cancellation.                 | A worker claims a lease, checkpoints progress and retries transient failures within the attempt budget.           |
| Periodic refresh | A persisted schedule creates individual jobs. Define overlap and missed-run behavior.                   | Deduplicate by schedule ID and scheduled instant. Coalesce missed refreshes by default.                           |
| Project service  | Explicit enablement, independent of viewers. Stops on disablement, removal or revoked access.           | A supervisor reconciles desired and observed state, restores a checkpoint and reconnects with backoff.            |
| Session service  | Starts once for a presentation session. Stops on explicit end or expiry after a reconnect grace period. | Recover the last checkpoint and input sequence. If recovery is impossible, report interruption and offer restart. |

**Finite job example.** The import captures the release digest, input revision and target project. A worker claims the run and receives a monotonically increasing attempt number. Every heartbeat, checkpoint and final publication must match the current attempt and live lease. A worker that resumes after losing the lease cannot replace a newer result. Write output into an attempt-specific location, then atomically publish a reference to the completed artifact. A newer input revision prevents the old build from becoming the current dataset. Keep the previous successful dataset available during refresh.

Assume at-least-once execution. Give external writes stable operation IDs or require reconciliation before retrying an uncertain result. Cancellation first records intent, then signals the worker, then terminates the isolated process after a grace period. A cancelled attempt cannot publish. Collect abandoned partial artifacts after retention expires.

**Continuous feed example.** The supervisor tracks desired state, owner lease, last heartbeat, source offset, latest successful update and failure reason. One active owner per project and feed ingests the feed and publishes versioned data. A standby can take over after lease expiry. Deduplicate replayed upstream records and expose data freshness independently of process health. Repeated failures pause restart attempts and surface an operator action. An idle wall never owns the feed.

Run application workloads separately from media processing. Apply per-project limits for CPU, memory, concurrent tasks, storage and outbound connections. Schedule fairly across projects. Heavy work cannot occupy the server event loop that handles wall synchronization.

### State, data and synchronization

Keep authored configuration in commits, app-owned durable domain data in namespaced storage, and operator state in a recoverable session snapshot. A saved presentation pins its app release and declares whether each dataset is frozen or live. Replaying a live binding can produce different data. For reproducible playback, retain the input snapshot and any simulation seed with the release.

Use one authoritative writer per session with a generation and increasing sequence number. Persist a snapshot plus sufficient subsequent events for recovery. The bus distributes compact state changes and artifact references. A late tile receives a snapshot, sequence watermark and subsequent changes. A sequence gap triggers replay or a fresh snapshot. A gateway restart reconstructs subscriptions from active bindings and durable state. Local process memory is a cache.

Publish simulation time as a clock anchor, playback rate and effective server time. Each tile derives its display time locally. For large dataset changes, stage the next version on each tile, collect readiness and switch at a shared timestamp. If a tile misses the deadline, keep the previous complete version or show a defined fallback according to the presentation policy. Transfer bulk data through the artifact path, outside the control bus.

For multiple gateway processes, commit state changes and an outgoing event record together. Each gateway follows relevant changes and resumes from its recorded position. Handle duplicate delivery by sequence number. Test restart and lag behavior before relying on this path for high-rate events. A dedicated streaming transport remains an option for demanding feeds.

## Background exceptions

A task declaration in source describes what can run. An independent project setting authorizes when it may run, for how long and at whose expense. The initial policy could allow scheduled refreshes and explicitly submitted finite jobs. A continuous feed requires a separate opt-in, a resource budget and a visible stop control. Only the task entry point starts. A task cannot implicitly activate the wall backend.

Classify work at submission. Session work stops with its presentation. Durable project work can continue after unbind and writes to a versioned project result. The next launch can read that result. Keep schedules pinned to an approved release until explicitly advanced. A source push cannot change an active schedule. Disabling a grant prevents new runs and triggers cancellation of affected running work.

**Example timeline.** At 06:00 a scheduled task builds the route dataset and exits. At 09:00 the gallery lists the project without executing code. At 10:00 a launch on a six-tile wall starts one backend. At 10:15 the operator changes slides and the same process handles the next view. At 11:00 the wall switches projects and the backend shuts down. The next morning's refresh can still run.

## Operations and upgrades

Provide a project-level **Applications** page showing published release, active sessions, running jobs, service health, data age and resource consumption. Authors can inspect failures and retry permitted work. Operators can start and stop sessions without managing deployment credentials. Administrators can pause a service, revoke a grant or disable a release. Correlate logs, metrics and audit records by project, release, session and run. Record who requested work and why it stopped.

Upgrade by creating a new authored revision. Validate configuration migrations in preview and retain the previous release while commits or runs depend on it. Existing sessions finish on their original release by default. A rollback restores the previous binding. Destructive domain-data migrations require a separate recovery plan because reverting a commit cannot undo external writes.

If an application fails, preserve the rest of the presentation. Show a configured still, last valid result with an age indicator or an unavailable state within its placement. On project deletion, stop new submissions, revoke access, drain or cancel active work and apply retention rules to artifacts and snapshots.

## Proposed validation before wider adoption

1. **Contract review.** Walk through the transport scenario and a second workload from a real project. Agree on who deploys code, what survives disconnection, which data must stay on site, and who pays for idle services.
2. **Backend pilot.** Demonstrate one server function, a resumable import and a continuous feed with a minimal status UI. Kill the worker during publication, restart the web server, retry the original request and cancel a run. Verify one current result and no lost accepted work.
3. **Presentation pilot.** Port the starter's city, zoom and route controls. Bind two independent walls to one dataset, reconnect one tile mid-animation, change slides and stop one session. Confirm that the other session and project feed continue.
4. **Extension test.** Have a second team publish a different application using only the documented contract. Measure deployment effort, command latency, tile skew, recovery time and resource contention under representative load. Decide whether the host API, queue and stream transport are sufficient before migrating existing projects.

## Decisions requested

1. **Code authors.** Are authors trusted members of one organization, reviewed collaborators or independent tenants? This drives isolation choices for both backend and browser code.
2. **Frontend flexibility.** Must projects run arbitrary React and WebGL, or can most views use a host-rendered scene API? Which views need to coexist with standard slide layers?
3. **Background work.** Which real tasks must run with zero walls connected? Identify the longest run, inputs, memory and GPU needs, schedules and restart expectations.
4. **Publishing.** Is a built-in Git remote needed in the first version, or would a Studio workspace with Git-backed history and export cover the first teams?

The proposed defaults are one workspace per project, one backend per independent gallery launch and no idle interactive processes. Review how designer slides reference filesystem entries, how component metadata maps to properties, and how renames and version changes affect those references after the runtime work.
