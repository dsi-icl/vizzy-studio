# Vizzy Studio · Multi-instance handover

13 December 2026 · Staff pilot · Phase 4.5

**Integrate from `codex/project-library` in a fresh worktree once the cluster changes have a commit.** The common base observed with `codex/cluster-prototype` was `6e7e43bac3a0f17e249e5b42f0a4dc983758cc86`. The cluster checkout contained uncommitted work. Its working diff and untracked paths were used only to identify overlaps. This branch has no dependency on those files. No production data or cluster configuration is included.

[Open the light and dark screenshot catalogue](admin-review/index.html) · [Operator guide](PROJECT_LIBRARY.md) · [Project library screenshots](admin-review/projects-light.png) · [Processing screenshot](admin-review/processing-dark.png)

## Integration order

1. Save the cluster implementation on its own branch. Create an integration branch and worktree from that commit. If using the bundle, verify it in a clone containing the common base and fetch its source ref to a new local ref. The bundle includes the full pilot history after the base.
2. Compare changes since the merge base on both sides. Review the 11 overlapping paths below again, including new untracked paths. A clean text merge still requires the storage and worker decisions below.
3. Merge the pilot history into the integration branch. Combine dependency declarations and register routes before regenerating the lock and route tree. Keep the cluster runtime, clocks, publication and binding logic. Attach the staff screens and the library reader to it.
4. Validate the integrated build on an isolated replica set and storage namespace. Run a takeover drill for each storage backend before broader rollout.

```sh
git bundle verify vizzy-project-library.bundle
git fetch ./vizzy-project-library.bundle refs/heads/codex/project-library:refs/heads/review/vizzy-library
git log --oneline 6e7e43ba..review/vizzy-library
git diff --stat 6e7e43ba review/vizzy-library
```

In the shared repository the source ref already exists. Use `codex/project-library` directly and skip the bundle import.

| Change group                                              | Commits in order                               |
| --------------------------------------------------------- | ---------------------------------------------- |
| Pilot, shell and staff-only organisation                  | `aedbcfb0`, `1fe4d109`                         |
| Project content, multi-select and OCR                     | `3020943d`, `e66667fb`, `dc442d7f`, `7bc48050` |
| Pool recovery, search maintenance and operational views   | `9d0c2514`                                     |
| Phase 4.5 storage boundary and reports                    | `5f3b5906`, `b8b80d70`                         |
| Staff navigation, accessibility, roles and audit feedback | `8528597b`, `f1e53933`, `6ec19b41`, `98a1de7d` |
| Visual review                                             | `e747db9d` and this handover                   |

## Overlapping files

Paths starting at `src/` are under `apps/web`. The table covers shared paths, including edits that may merge automatically.

| Path                          | Integration decision                                                                                                                                                                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/package.json`       | Keep the Pacer, English model and Tesseract dependencies with the cluster's AWS and editor packages. Carry the root catalog and DB subpath export.                                                                                                                     |
| `bun.lock`                    | Regenerate with the repository's Bun version after combining manifests. Check the frozen install.                                                                                                                                                                      |
| `turbo.json`                  | Preserve cluster and storage inputs. Keep `LIBRARY_TEST_MONGO` scoped to disposable tests.                                                                                                                                                                             |
| `src/routeTree.gen.ts`        | Keep both sets of route source files and regenerate with the router plugin through the web build.                                                                                                                                                                      |
| `src/routes/admin/stats.tsx`  | Place cluster members and stale telemetry in the shared shell. Keep Processing and Audit links, query error feedback and the distinction between local and cluster metrics.                                                                                            |
| `src/server/admin.ts`         | Retain cluster status, binding release and snapshot broadcasts. Keep `String(_id)` as the fallback for mixed user IDs.                                                                                                                                                 |
| `src/routes/api/uploads/$.ts` | Publish originals durably, including the object-store path. Preserve Tus source retention, pooled video input, image policy and tile routing. Enqueue optional OCR only after asset creation.                                                                          |
| `src/lib/jobs/repo.ts`        | Prefer the cluster's MongoDB `$$NOW` lease predicates for claims, renewal, recovery and completion. Retain fresh claim IDs, type and pool filters, `sourceVersion`, indexes, tile transactions and guarded completion results.                                         |
| `src/lib/jobs/mediaWorker.ts` | Preserve staged writes and the cluster's publication calls. Publish complete variants before acknowledging the job. Check lease ownership and unlink video inputs only after accepted completion. Keep OCR draining, presence, reconciliation and elected maintenance. |
| `src/lib/serverAssetUtils.ts` | Keep the tile response reader and the optional staging directory for `generateVariants`. Propagate failed staged writes.                                                                                                                                               |
| `src/workers/imageTiles.ts`   | Keep object downloads, tile publication and root verification, fresh claim ownership, heartbeats and worker presence. Preserve XYZ tile routing. Never run OCR on tile sources or their derivatives.                                                                   |

## UI and access contract

The persistent `routes/admin/route.tsx` shell owns navigation, title and `subHeaderSlot` actions. `AdminMemory` keeps filters, pagination and scroll for returns within the mounted admin area. Search terms, dialog contents and bulk selections are not written to browser storage. Account-specific layout and sort preferences survive reloads. `AdminFeedback` provides loading rows, notices, empty states and job confirmations. `ResourceTable` and `TableDisplay` use TanStack Table. Pacer debounces searches.

`components/library/ProjectLibrary.tsx` receives rows, controls and callbacks. `routes/admin/projects.tsx` owns the staff queries and actions. Keep `StaffTools`, `LabelManager`, `BulkActions`, `Collaborators`, `ImageScan` and the staff data source behind staff permissions. Any future Quarry use needs its own authorised data source. The ordinary user flow remains in Quarry.

| Capability                                                                                   | Administrator | Operator                                      | Signage-only user | Standard user   |
| -------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------- | ----------------- | --------------- |
| Overview, Projects, Users, Public Assets                                                     | Yes           | Yes                                           | No                | No              |
| Staff notes, multiple labels, shared collections, smart collections                          | Yes           | Yes                                           | No                | No              |
| Search current slides and OCR, inspect project media and recent activity                     | All           | Creator or collaborator                       | No staff access   | No staff access |
| Bulk labels or collections                                                                   | Yes           | Yes                                           | No                | No              |
| Bulk add editor or viewer                                                                    | Yes           | Yes                                           | No                | No              |
| Bulk project metadata                                                                        | Yes           | Owner or editor                               | No                | No              |
| Archive or restore                                                                           | Yes           | Owner                                         | No                | No              |
| Processing history and coverage                                                              | Yes           | Limited worker identity and sanitised details | No                | No              |
| Retry a job, request full check, global audits, statistics, configuration, walls and devices | Yes           | No                                            | No                | No              |
| Signage                                                                                      | Yes           | Yes                                           | Yes               | No              |

Operator collaborator management is an existing staff power. Adding a collaborator changes subsequent project access. Archive skips projects used by signage. Saved private views belong to their creator. Shared smart collections store filter criteria and resolve results for the current actor. CSV omits staff fields and slide text. `projectLibrary.fns.ts` and `operations.fns.ts` enforce middleware independently of tab visibility. Keep actor and role scoping on cached results.

Overview links to project filters and individual failed jobs. Processing shows missing workers, delayed coverage, inspection failures and queue eligibility. Workers count as live for 35 seconds after a heartbeat. Coverage older than 20 minutes is marked delayed. Statistics and Audits link back to Processing. Administrators confirm checks and retries. Manual image scanning remains subject to project access.

## Storage, jobs and recovery

**The delivered runtime still uses shared files.** Use a single writable `ASSET_DIR` with hard links, the same MongoDB replica set and the same source namespace on all eligible hosts. Keep the durable `.vizzy-pool` with its volume. A missing mount can look like an empty directory. Check mount identity before starting workers. Never copy a marker between independent volumes.

- `server/libraryStorage.ts` is the adapter boundary for OCR, file checks and duplicate fingerprints. In bucket mode return the cluster's `assetReader(directory)` from `libraryReader`. Its `size(name)` must return null only on confirmed absence and throw on transient failures. `stream(name)` supplies the original bytes. A short or oversized stream fails the read. Optional `inspect(name)` provides size and a version token. Without it, object keys must be immutable and asset changes must update the asset stamp. Provide an object version or ETag for mutable keys. A failed inspection leaves the affected record unchanged and a later sweep retries.
- Connect `lib/jobs/mediaPool.ts` to a stable storage namespace ID in bucket mode. All members of a pool must see the same bucket, prefix, originals and pending video inputs. Keep local scratch directories per attempt. Port source staging, `mediaResults.ts` publication, video size lookup, legacy adoption and cleanup to that backend. The reader alone covers only inspection and OCR. An empty local cache cannot establish absence in remote storage.
- Regular media and the separate OCR queue run inside Vizzy. OCR uses a worker thread and a local English WASM model. `workers/imageTiles.ts` runs separately, on the same host or another eligible host in the configured `IMAGE_DEEP_ZOOM_NODE_ID` pool. An interrupted Tus transfer requires access to the original upload store. A completed upload can survive a process loss once its source and queue state are durable.
- Claims use 30-second leases with a unique owner per attempt. Expired owners lose completion rights. Regular media and OCR have three attempts by default. Reconciliation repairs asset metadata after a completed job. The maintenance sweep can recover a missed OCR enqueue. Check missing source data before retrying failed jobs. Retry resets attempts and, for a tile job, updates the matching asset in the same transaction. Old videos with machine-local temporary inputs must drain on their original hosts.
- `imageTextPolicy.ts` excludes tiled, deleted, hidden and oversized images. OCR accepts a single supported raster frame up to 10 MiB, 12 million pixels and 5,120 pixels per side, scaled to at most 2,000 pixels per side. Blank and low-confidence results are valid. Fingerprinting separately caps non-tiled originals at 64 MiB. Keep `tools/packageOcr.ts` and the Nitro compilation hook. Verify `.output/server/library-ocr` contains the worker, engine, WASM binary, licence and English model.

## Database and load

Use a replica set with transactions, change streams and index creation enabled. See `packages/db/src/collections/projectLibrary.collection.ts` for the collection contract. The pilot adds collections and indexes lazily. No destructive migration is required.

| Collection                                          | Lifetime and purpose                                                                                                                                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projectLibraryDefinitions`, `projectAdminMetadata` | Durable staff-only definitions, assignments, notes and latest undo receipt. Back up with the projects. Undo is actor-specific and expires after ten minutes.                                                           |
| `projectSlideIndex`, `projectImageText`             | Derived slide projections and asset OCR. The slide index has a seven-day TTL on `indexedAt`. OCR is versioned by asset and has no equivalent TTL. Include derived text in retention and permanent-deletion procedures. |
| `libraryProjectChecks`, `libraryAssetChecks`        | Derived checks keyed by project or asset ID. Regenerate after moving storage.                                                                                                                                          |
| `libraryMaintenance`, `processingWorkers`           | Maintenance ownership and coverage by pool, worker heartbeat by ID. The worker TTL on `seen` is one day.                                                                                                               |
| `jobs`, `audits`                                    | Existing work queue and audit history. Keep queued payloads, attempt metadata, results and audit records through rollout.                                                                                              |

Run `ensureJobIndexes` from `lib/jobs/repo.ts` at worker startup. Preserve the claim index on `nodeId/status/runAfter/createdAt`, lease and update indexes, descending history indexes with status and type variants, `type/payload.assetId`, reconciliation by pool and status, and `status/completedAt/type` for incremental counts. Verify deployed indexes with MongoDB's `getIndexes()` before traffic.

One observer per pool renews a 45-second maintenance lease every ten seconds. It watches projects, commits, assets and OCR, batches project work in hundreds and sweeps every ten minutes. Asset changes are coalesced for 30 seconds. Searches also repair cold or stale slide projections.

**Capacity limits.** Overview returns 20 rows per request. Global totals and duplicate comparisons still require a server-side pass over the eligible catalogue. Bulk history is capped at 100 operations. Projects use 25-row cursor pages and Processing uses 25-row offset pages. `jobCounts.ts` keeps an in-process checkpoint of older completions per database. It queries recent and non-terminal jobs live and rebuilds history after 30 minutes. Retention and backdated repairs can temporarily skew counts. Job-specific queries bypass the checkpoint. If queues become tenant or pool scoped, partition both counts and job listing by the same scope. Today Processing totals cover the database and coverage refers to the current pool.

## Verification and rollout

All runs used synthetic data on a disposable local MongoDB replica set and a production Bun/Nitro build. The browser harness used Chromium on localhost. No live bucket or multi-host cluster was used.

- Production web build and web TypeScript check passed. Changed-file lint reported four existing deprecation warnings for legacy media paths.
- The library, OCR and governance suites passed 9 tests with 148 assertions. Five additional image, asset and signage suites passed 88 tests.
- Chromium passed 15 library cases plus 5 admin and project regressions. The role fixtures include admin, operator, signage-only and ordinary accounts. The checks cover staff navigation, private content, bulk previews, labels, smart collections, confirmations, keyboard focus, retained filters and scroll, and offline feedback.
- [The catalogue](admin-review/index.html) contains 34 captures of 14 pages plus project details, label management and tablet Projects in each theme. Page and panel widths were checked at 768 and 1024 pixels. Tables may scroll inside their containers.
- The media recovery drill passed competing claims, expired worker replacement, variant reconciliation, background OCR and mutable-head updates. Non-filesystem test readers exercised successful reads, transient failures and invalid lengths.
- One local run on 3,000 presentations and 30,000 slides returned 120 matches in 1,997 ms cold and 500 ms warm on a second client. Concurrent searches took 315 and 345 ms. The review sweep took 1,001 ms. These measurements describe this fixture only.

Set `LIBRARY_TEST_MONGO` to a disposable replica set. Use the repository's seeded test harness for Playwright with `TEST_BASE_URL` pointed at that test server. **Seeding resets the selected database.** Keep test secrets, storage, ports and auth files separate from all deployments.

```sh
bun test apps/web/src/server/projectLibrary.test.ts apps/web/src/server/libraryOcr.test.ts apps/web/src/server/governance.test.ts
bun apps/web/tools/test-media-recovery.ts
bun apps/web/tools/benchmark-library.ts
bun test --conditions=production apps/web/tests/unit/imageDeepZoom.test.ts apps/web/tests/unit/imageProcessing.test.ts apps/web/tests/unit/nitroAssetRoutes.test.ts 'apps/web/src/routes/api/assets/-$uri.test.ts' apps/web/src/server/signageTransition.test.ts
bunx playwright test --config apps/web/tests/playwright.config.ts --project chromium project-library.spec.ts admin-auth.spec.ts project-admin-regressions.spec.ts
```

### Integrated staging checklist

- [ ] Back up MongoDB, originals, pending video inputs, tile data and the pool marker. Record active transfers and job counts by type and state. Drain incompatible legacy workers before switching queue semantics.
- [ ] Verify the same original is readable from two gateways. Check object-store outage, recovery, permanent absence and repeated reads without a local copy. Confirm an outage does not generate false missing-file reports.
- [ ] Upload from A. Stop A after queueing and again during processing on a separate run. Confirm B takes over, publishes complete variants once and repairs metadata. Repeat for video, optional OCR and the separate tile worker. Confirm Vizzy serves new tiles from MBTiles and S3.
- [ ] Exercise a blank raster, an oversized original and a tiled image. Confirm OCR never blocks publication. Check search after a head change, archive, restored access and revoked membership.
- [ ] Check all four roles against the integrated server, including direct navigation, server permissions, shared smart collections and private notes. Verify bulk edits propagate to another gateway and Quarry stays unchanged.
- [ ] Compare both themes against the catalogue. Confirm cluster member metrics, worker status, per-job links, audit feedback, expired lease recovery and manual retry. Monitor queue age, DB load, inspection duration and storage reads during a staff-only canary.

### Rollback

Pause new uploads and background claims before replacing workers. Drain or preserve in-flight jobs and Tus inputs. Roll web and workers back together to a mutually compatible release. Keep a compatible consumer for pooled and OCR jobs if the old version cannot claim them. Preserve staff collections, queue records, original data and pool identity. Recheck playback, project access and worker counts before reopening traffic. Rebuild derived indexes only after confirming the storage mapping.
