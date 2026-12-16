# Gateway upgrades and runtime recovery

> Historical implementation notes. For current source branches, test fixtures and named inputs, use the [workspace guide](WORKSPACE_STAGING.md). Application-specific examples and installers have been retired.

## Rolling a compatible build

This change keeps the protocol 5 frames, discovery key, checkpoint representation and existing indexes compatible. New heartbeat and execution fields are optional. Previous gateways appear as legacy in Admin → Stats. A matching protocol number alone cannot guarantee application compatibility.

1. Confirm enough remaining runner slots for active walls and tasks. Verify shared MongoDB, configuration, storage and peer connectivity. Record the installed image digest and rollout baseline. Keep both generations of hashed browser assets available through the load balancers and keep each active browser on a compatible server build during the rollout.
2. Start one replacement with its own reachable peer endpoint. Probe GET /api/ready directly. The first request starts discovery. Admit only HTTP 200 with status ready. HTTP 503 can indicate startup, discovery, joining, incompatible or draining. Use a separate process liveness probe. The readiness check is for gateway membership, independent of Linux runner availability.
3. Check Admin → Stats on both nodes. Confirm expected boot IDs, builds, protocol, peer round trips and screen counts. A new node waits for a round trip with every visible member. Once admitted it tolerates a dropped peer so a single crash cannot eject all survivors. Stale discovery still withdraws readiness. An isolated node with an empty peer list can start alone, so compare against the expected inventory.
4. Withdraw the outgoing gateway from both balancers. On a Phase 13 Linux gateway send SIGUSR2 to the **web Bun process**. For a container running Bun as PID 1 use `podman kill --signal USR2 <container>`. Confirm 503 draining and the peer's drain indicator. Never send this signal to a legacy process. Older builds need manual balancer withdrawal and their original health check.
5. Allow in-flight steps to settle. The scheduler stops picking up work, closes idle guests and releases feed sockets on reconciliation. Leases expire naturally. Check Code → Runtime on another gateway. A lease can last 15 seconds plus reconciliation and guest startup. Existing browser sockets stay connected during drain. Arrange a reconnect and verify edits are saved before stopping the outgoing process. Confirm screen counts and checkpoint progress before repeating.
6. To roll back, start the previous compatible image, check membership and reverse the traffic change. A drain is one-way until restart. Keep optional fields in MongoDB. Older builds do not refresh the new counters.

**Compatibility boundary.** A live member advertising another protocol blocks readiness on upgraded nodes, stops scheduler admission and prevents canvas save coordination. It is excluded from peer links. Remove the incompatible instance and wait for its heartbeat to expire. The default membership lifetime is ten seconds. A load balancer must honor the probe. Direct requests, already connected clients and legacy gateways are not fenced by it. Use a coordinated stop for incompatible protocols or destructive schema changes. For future changes deploy tolerant readers first, then writers, and retire old fields only after the rollback window.

## Budgets and recovery

See [execution capacity](PERSISTENT_SERVICES.md#execution-capacity) for current per-worker limits. Existing machine and supervisor limits take precedence. Each guest has at most one CPU and 256 MiB. CPU is throttled. Guest RPCs have a five-second deadline per exchange, separate from runner startup. Invocation envelopes are limited to 256000 input bytes and 64012 output bytes. Build jobs use the compiler limits. There is no direct guest egress. The approved Bitcoin broker sends a fixed subscription per connection under its project lease. This does not meter network framing or upstream ingress.

Busy function calls return 503. Schedulers skip claims when full so another gateway can run them. Prefer a shared wall backend and public snapshots for synchronized screen reads. These limits are per gateway, not a distributed quota or a fairness guarantee. Measure simultaneous call bursts, CPU throttling and memory pressure on staging before tuning them. A closed runner cannot reliably distinguish memory exhaustion from a transport failure.

Project editors can open Code → Runtime for the last 50 claimed services, refreshed every five seconds while open. Timestamps come from MongoDB. A held lease does not prove a healthy upstream. A resume counts a fresh backend or broker claim with stored state, including planned restarts. Normal renewals and scheduled task iterations do not count. Duration covers claim through checkpoint preparation. Failed scheduled steps retain the previous state and retry after 30 seconds. The last failure stays visible after recovery. Stateless calls and skipped claims have no lease history. The view omits payloads, commands and lease tokens.

## Repeatable checks

Use a disposable replica set with VIZZY_TEST_MONGO. Run the cluster smoke and routing tools under apps/web/tools with Bun, then workspace-continuity.ts --crash on a Linux runner. Use editor-convergence.spec.ts with TEST_SECOND_GATEWAY pointing to the other build. These checks simulate process loss on one host. They do not exercise physical display timing, host partitions, real load balancers or multi-host capacity.
