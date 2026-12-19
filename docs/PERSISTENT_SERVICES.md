# Persistent project services

A project can keep collecting and processing approved inputs while its walls are idle. The host manages provider connections. Service code runs as a sequence of bounded isolated calls with a durable checkpoint. Unrestricted processes and direct network connections are unavailable.

## Deployment authority

The project's default stage has one published presentation commit. Its immutable release records a VFS source commit, compiled artifact digest, service settings and dependencies. That one release supplies all project services. There is one MongoDB run per project and service name, regardless of wall count or how many releases include that name.

| Action                                                                            | Service effect                                                                        |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Git push, edit, build, pin, Studio preview                                        | None                                                                                  |
| Publish another stage or bind an older wall                                       | No change of service source                                                           |
| Publish on the default stage, change the default, or restore a published revision | Reconcile the service set from the new publication                                    |
| Remove a service, disable it, unpublish, archive the stage or delete the project  | Stop scheduling the affected services and reject late service checkpoints             |
| Publish a version with a different contract number                                | Start that reducer with empty state. Old consumers receive no new service value       |
| Roll back code with the same contract                                             | Continue from the most recent compatible checkpoint. Publication does not rewind data |

Reconciliation is asynchronous. A guest already executing at a switch can finish computation. Its result requires a valid attempt and a transactional write against the current default stage and published commit. An old guest cannot commit its result after a source switch. The runtime checks publication before invocation too. Services have no direct side effects. Different services may finish their first ticks at different times. State visibility across multiple services is not atomic.

Wall backends keep their own pinned release and consume matching service names and versions through `event.services`. A wall can keep showing its previous snapshot while the producer is absent. Scheduled tasks retain their independent publication and opted-in bound-release rules. Keep singleton ingestion in a service.

## Enable a service

1. Add `server/services/Prices.ts` following the [SDK example](../packages/sdk/README.md#persistent-services-in-sdk-07). Keep private state in the returned JSON and put the view for wall backends under `public`.
2. Open **Runtime → Tasks and feeds**. Choose **Always running** or **While project is on a wall**. The latter follows any Gallery or signage binding for the project, including older pinned releases. Both modes work independently of how many screens are connected. Services start disabled.
3. Choose a positive contract version. Increment it if the previous checkpoint or public value is incompatible. Select **Warm standby** when another gateway should preload the artifact and cache the latest private checkpoint. Save schedules.
4. Have an administrator approve the required named inputs. Input grants remain project-wide and independent of publication.
5. Build, pin and publish on the default stage. Check the service row in Code for owner, VFS source hash, release ID, generation, failures and recoveries. The source fields describe the last successful checkpoint.
6. To stop the service, publish a disabled configuration or unpublish the default stage. To revoke an input immediately at the next configuration check, revoke its project grant.

Use the [staging guide](WORKSPACE_STAGING.md) for input limits and provider backoff. Samples can repeat, be truncated or be missing after an outage. Deduplicate by provider ID. Use a replay-capable source for complete event history.

## Cluster behaviour

- Start every gateway with the same MongoDB replica set and shared storage. Send startup and readiness probes to each instance even without visitors. Each gateway needs its own stable node ID and a directly reachable private peer endpoint. Keep the existing authenticated WebSocket mesh on a trusted private network. Its transport is unencrypted and can carry private service checkpoints and function arguments.
- Cluster heartbeats run about every second. Membership expires after five seconds. A 400 ms runtime pulse schedules independent work. Discovery reconciles releases and bindings about every two seconds. Repeated work for the same logical run is coalesced.
- Weighted rendezvous hashing ranks compatible ready nodes by stable identity and capacity. A high one-minute load per available processor or very low free memory reduces placement weight with hysteresis. Free slots and per-project limits gate new work. Existing owners retain placement while healthy. Fallbacks wait briefly and can claim if a preferred runner is unavailable. MongoDB decides competing claims.
- Each service, wall backend and input has its own lease. The provider connection owner may differ from the service owner. The broker coordinates one logical subscription per project, input and approved binding digest. The live connection closes on missed renewal. A disconnected or suspended process can overlap briefly at the provider during recovery.
- MongoDB time sets a 2.4 second lease. Long invocations renew every 600 ms. Successful ticks retain ownership. Every new attempt fences previous writes, and ownership changes increment the generation. An expired owner cannot publish through a stale checkpoint. Recovery requires a MongoDB majority and spare execution capacity.
- A drain (SIGUSR2) withdraws capacity, closes guests and releases fenced leases. Peers receive an immediate wake-up after release. A crash requires lease expiry. Keep a draining gateway alive until replacements are healthy. There is no guarantee of gapless provider reconnection.
- Each successful service tick commits its whole checkpoint with majority acknowledgement. Ordered public snapshots travel over the peer mesh with MongoDB reconciliation for late or missed updates. Warm standby preloads the immutable bundle and caches parsed private state on a peer. It checks sequence and bytes against the authoritative claim before use. Guest creation still uses the isolated runner pool. No standby opens a second subscription for redundancy.
- Screen and controller sockets can use round-robin gateways. The receiving gateway authenticates and audits commands, then queues them durably and wakes peers. An unavailable or full gateway can route authorised function invocations to another eligible runner by artifact hash. Calls have a 28 second response timeout and no automatic replay. Builds and Studio dry runs still need local execution capacity.

## Limits and rehearsal

Up to four enabled services per release share the project's configured production budget with wall backends. Guest request and response limits remain 256,000 and 64,012 bytes including framing. The event, prior checkpoint, feed windows, storage and service projections all contribute to the combined request. Plan capacity for a lost node. Every service checkpoint uses a transaction on the project document. Measure MongoDB write rate and contention before increasing service counts or update frequency.

Run `bash tooling/testing/workspace-acceptance.sh` on the isolated Linux test host with `VIZZY_TEST_MONGO` pointing at a disposable local replica set. The service rehearsal starts separate gateway processes, exercises remote function routing, switches service source beneath a pinned wall, suspends and resumes the owner, drains the successor, kills a process, starts a replacement and unpublishes. The continuity rehearsal separately kills a live upstream subscriber. A process suspension approximates loss of reachability. Multi-host network partitions, replica-set elections under load, real load balancers, external provider replay and panel refresh timing still require staging.

## Execution capacity

Open **Administration → Configuration** and search for `execution.`. Values are whole numbers from 1 to 16. Each gateway refreshes settings during its execution checks, normally within 15 seconds. Changes apply on admission. Lowering a limit leaves existing processes running.

| Key                 | Default | Scope                                                                              |
| ------------------- | ------: | ---------------------------------------------------------------------------------- |
| `execution.backend` |       8 | Persistent production services and wall backends per project on this worker        |
| `execution.request` |       2 | Concurrent functions and tasks per project on this worker                          |
| `execution.preview` |       6 | Draft services and wall backends across all branches of one project on this worker |
| `execution.reserve` |       2 | Worker slots kept free of previews for production and other work                   |

The supervisor's configured capacity remains the hard ceiling. On workers with more than one slot, persistent processes leave one slot for short work. Preview admission also considers the reported logical CPU count and total memory at 256 MiB per process. These are conservative allocation limits, not measurements of spare CPU or RAM. A reserve at or above worker capacity disables new local previews. Use the project's Runtime activity panel to check the responding gateway's free slots, project usage and effective preview ceiling. Behind a load balancer consecutive reads may refer to different gateways.

For example, one draft service plus Studio and three live walls needs five preview processes. A published-data preview of the same project needs four since it reuses the production service's public output. The number of screens, slides and programmable elements does not change this calculation.

The lease holder prefers local execution. When admission is full it can delegate individual service or wall steps to eligible peers over the existing cluster connection. Peers load the immutable artifact and reuse a process across consecutive ticks. Only the lease holder can commit a checkpoint, storage changes or command consumption. Studio lists delegated entries. Insufficient cluster capacity stalls preview advancement. Retry after capacity becomes available. Allow for peer latency and spare capacity during a worker outage. The preview still has a single coordinator and a combined checkpoint budget.
