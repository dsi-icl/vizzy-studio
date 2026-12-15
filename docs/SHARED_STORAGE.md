# Shared media and SeaweedFS

## Deployment recommendation

Three independent hosts can each run Vizzy and one SeaweedFS master, volume server, filer and S3 gateway. Use separate service accounts and resource limits, dedicated storage disks and enough remaining CPU, RAM, disk throughput and network capacity to handle a full wall launch after losing any one host. Keep FFmpeg and Sharp scratch traffic away from volume disks. Schedule a simultaneous gateway and volume restart drill before production.

| Connection                        | Allowed path                                                           |
| --------------------------------- | ---------------------------------------------------------------------- |
| Browsers, screens and controllers | Existing load balancers to Vizzy over HTTPS and WSS                    |
| Vizzy and image workers           | Private HTTPS S3 endpoint with health checks across gateways           |
| SeaweedFS peers                   | Private service network only, including required HTTP and gRPC traffic |
| Metadata                          | Filers to a shared highly available metadata store                     |
| Administration                    | Restricted management access only                                      |

Do not expose filer, master, volume or S3 administration endpoints through the public balancers. Use service authentication and encrypted internal traffic. See [SeaweedFS security](https://github.com/seaweedfs/seaweedfs/wiki/Security-Overview) and [production setup](https://github.com/seaweedfs/seaweedfs/wiki/Production-Setup).

Use three master voters on different hosts. Use real failure-domain labels. With one volume server per host in one rack, placement `001` stores a second copy on another server in the rack. Placement `010` needs two different racks in the same data center. The local test simulates racks on one computer. Confirm placement on the actual bucket, monitor under-replication and plan repairs. See [replication semantics](https://github.com/seaweedfs/seaweedfs/wiki/Replication).

SeaweedFS [supports MongoDB for filer metadata](https://github.com/seaweedfs/seaweedfs/blob/master/weed/command/scaffold/filer.toml). Evaluate a separate database and restricted account on the existing replica set. Load test the extra metadata operations alongside binding and job leases. Avoid separate uncoordinated embedded stores on each filer. Back up both metadata and volumes and test restoration.

## Enable shared media

Operate SeaweedFS separately from the Vizzy supervisor. A stable, private S3 origin can front multiple gateways. Vizzy does not provision the storage cluster or control replication, placement or upgrades.

### Agent deployments

Use the normal MongoDB `config` collection for shared connection settings. The agent resolves the single encrypted `storage.s3` record during setup and writes the resolved settings into the service environment files with mode 0600. Workers receive only their own settings. The cluster encryption key remains outside the storage record. The settings are deployment-wide and are never exposed as project inputs.

1. For the first node, provide the values below during `sudo vizzy setup`. If the record is absent, setup retains the existing environment-based behaviour. Run `sudo vizzy storage-import` once on a configured S3 node to create the encrypted record. This command refuses to replace an existing record.
2. Subsequent `sudo vizzy setup` calls obtain the S3 settings from the collection. Existing environment-only nodes can opt in with `sudo vizzy storage-sync` followed by `sudo vizzy restart` on each node in turn. Verify service readiness before proceeding.
3. On managed nodes, `sudo vizzy activate` resolves the record again. A service restart alone and rollback reuse the local settings. For credential rotation, update the encrypted record with the configuration service and sync each node before revoking the previous credentials. No live switch occurs. A missing managed record, decryption failure, or conflicting endpoint or bucket stops resolution. A destination change requires an offline migration and fresh provisioning.
4. Direct container deployments still use environment values. The agent owns discovery and rendering. No per-request database read or storage admin account is required.

Create a dedicated private bucket. Use bucket-scoped read, head and write permissions. Screenshot cleanup also deletes its previous generated assets. The test uses disposable credentials.

| Variable                | Example             |
| ----------------------- | ------------------- |
| VIZZY_S3_ENDPOINT       | https://s3.internal |
| VIZZY_S3_BUCKET         | vizzy-staging       |
| VIZZY_S3_REGION         | us-east-1           |
| VIZZY_S3_ACCESS_KEY     | Inject at runtime   |
| VIZZY_S3_SECRET_KEY     | Inject at runtime   |
| IMAGE_DEEP_ZOOM_NODE_ID | staging-image-pool  |

The installation records a non-secret storage.destination value in MongoDB. It identifies local mode or hashes the normalized S3 endpoint origin and bucket. Credentials can rotate independently. For an existing environment-only installation verify these values before the first upgraded gateway or worker starts, since that first process establishes the record. For encrypted storage.s3, start the agent sync or gateway first to check the decrypted destination and establish the record. The worker needs only its resolved settings and a matching record. It checks again on health updates.

This guard detects conflicting starts, including changes in environment files. It cannot detect two different local directories, a storage service replaced behind the same URL or protect against older running binaries. Stop writers for migration. The media copy tool alone does not migrate workspace objects or change the record. For S3 restore into a fresh database the archive tool rewrites the destination. Moving a pinned local installation to S3 requires a separately verified offline database and workspace migration.

Use an endpoint origin with path-style bucket addressing. Omit all five S3 variables for local files. Partial configuration fails validation. Shared mode uses the bucket as the origin. Cached immutable tiles may still be served after an object disappears. Verify migrations directly against storage. The existing image upload policy and pixel limits still apply.

- `assets/<filename>` holds finished images, variants, fonts, screenshots, video outputs, previews and deep-zoom originals. Vizzy streams from storage after authorization and forwards single byte ranges. The application uses one signed PUT per object. Verify upload limits, proxy timeouts and available local disk for large media.
- `tiles/<sourceId>/<z>/<x>/<y>.webp` holds image tiles. The Node worker downloads the source, creates a local MBTiles archive, converts TMS rows to XYZ and uploads eight tiles at a time. It verifies the root before marking the asset ready. Give workers sharing this bucket the same image pool ID. Keep scratch and local image output on the same filesystem for hard links.
- In filesystem mode the gateway opens the worker MBTiles database read-only and converts XYZ to TMS rows. In S3 mode the same routes read individual WebPs. Geographic maps use MAP_TILE_ARCHIVE on each gateway or a MAP_TILE_BASE_URL endpoint.
- Each gateway caches up to 128 MiB of tile data with an allowance per key, merges concurrent requests for one tile and allows 32 active upstream tile requests with 1,536 queued. Each request checks access before serving bytes or a 304. Overload and storage outages return 503 for tile requests. A new gateway starts cold.
- Pending video inputs use `video-inputs/<filename>`. Allow staging, retrieval and cleanup under this prefix. Keep pending inputs until processing finishes. Shared media and OCR jobs can resume on a peer using the same storage identity once a lease expires.
- Local output copies still consume disk. Monitor capacity. Interrupted uploads may leave unreferenced objects. Retain local files and backups until rollback and retention procedures are validated. Custom controller files and file-only Tus uploads remain host-local. With S3, use the same database, object namespace and build on every gateway. Drain old uploads before upgrading. Existing local sessions do not migrate. See [upload recovery](WORKSPACE_MEDIA.md#upload-receipts-and-readiness).
- Allow PUT, GET and DELETE under `upload-parts/`. MongoDB coordinates offsets. The media worker removes expired temporary objects. The gateway completing an upload needs scratch space for the entire file. Drain transfers before backup and count staged bytes separately from long-lived media. Restoring an archive does not extend grants or change their original storage namespace.

## Wall tile delivery

Both canvas and DOM views paint decoded cells as they arrive. The preview and previous complete grid cover gaps. Each new cell replaces the pixels beneath it so transparency is preserved. During consistent panning the browser can request up to two leading tiles at low priority. Changes in zoom or rotation suspend prediction. An idle browser check alone will not exercise this path.

The browser marks speculative reads with **X-Vizzy-Tile: prefetch**. Forward this header through both load balancers. Each gateway admits at most two speculative loads and skips new ones when visible work is queued or only one slot remains. Visible requests can reuse in-flight reads.

Use a coordinated restart with protocol 5 on every gateway. Configure identical S3 endpoint and bucket values. Gateways batch hashed tile availability hints over the mesh every 50 ms. Each gateway tracks up to 4,096 remote hints for up to 60 seconds. Up to eight peer reads can run concurrently with a 100 ms timeout. Peers serve completed cache entries only. Missing, slow or unavailable peers fall back to S3. Simultaneous cold misses on different gateways can still reach storage independently.

Keep the mesh port private on an encrypted network. Tile bytes use signed HTTP requests and responses on that port, separate from the playback WebSocket. Signatures do not encrypt the payload. Keep the peer route off the public load balancers.

## Copy existing data

Pause writes and drain media jobs before the final pass. Use a fresh staging bucket first. From the repository root, build the tool for Node 26 and supply only Vizzy asset and image tile directories. Omit either directory flag if unused. Repeat for each host with unique files.

```sh
bun build apps/web/tools/migrate-storage.ts --target=node --outfile=apps/web/.output/migrate-storage.mjs
node apps/web/.output/migrate-storage.mjs --assets /data/assets --tiles /data/image-tiles
node apps/web/.output/migrate-storage.mjs --assets /data/assets --tiles /data/image-tiles --apply
```

The default pass counts missing objects and checks existing objects by SHA-256. Apply requests conditional creation and reads back each new object for verification. A mismatch stops the run. It skips hidden asset files, symlinks and subdirectories and reads only image MBTiles archives in the tile directory. It never deletes source files or updates MongoDB. Repeat the dry run until it reports no missing objects. Verify real assets and tile sets before enabling S3 across the deployment. Rollback after new writes requires reconciling those objects back to the old storage.

## Repeatable test

Use a verified [SeaweedFS release](https://github.com/seaweedfs/seaweedfs/releases) with the full weed executable. Tested with 4.57. The tool starts a single master, three volume processes and a filer with S3 on loopback, using temporary storage. Reserve ports 29330, 29333, 29336, 29337, 29801–29803, 29888 and corresponding gRPC ports offset by 10000.

```sh
bun --conditions=production apps/web/tools/seaweed-smoke.ts /path/to/weed
```

For the HTTP and queue tests, first build the Bun web server with `NITRO_PRESET=bun`, then run `bun tooling/scripts/prepare-image-worker.mjs`. Set `VIZZY_TEST_MONGO` to a disposable replica set URI before running the same command. The script creates and drops a unique test database. It tests a remote worker, an authorized public asset, revocation after warming the cache, suffix ranges, migration and reads after stopping a volume holding the sample data.

The HTTP test warms a tile on B, removes its origin copy and verifies A can still serve it. It splits 768 logical requests between two gateways by alternating groups of 12 tiles per simulated screen. It repeats the burst warm, stops B, verifies storage fallback and runs both mixed and warm bursts on A alone. The HTTP test uses 768 keys with two alternating, approximately 125 kB WebP payloads. This is about 96 MB per burst. A 1 Gbit/s link would need roughly 0.77 seconds for the payload alone. Warm gateway caches remove storage reads but still send those bytes to the screens. Test controller traffic, both load balancers, real wall credentials, concurrent video, repeated pans, network contention and cold failover in staging. Loopback results exclude decoding and rendering. Loss of an entire host, master quorum changes and filer metadata failover require separate tests.

Run `bun apps/web/tools/tile-browser.ts` with Playwright Chromium installed or set `CHROMIUM_PATH` to the executable. The fixture delays one tile, checks visible detail and transparent pixels before releasing it, then pans and checks that both predicted tiles are reused without duplicate downloads.

### Local burst test limits

A separate Ubuntu 26.04 WSL run with Bun 1.4.4, Node 26.15 and SeaweedFS 4.57 served all four 768-request HTTP bursts without a reported rejection. Latencies are milliseconds.

| Gateways and cache state      | Median |  p95 | Maximum |
| ----------------------------- | -----: | ---: | ------: |
| Two, 766 cold                 |    972 | 1486 |    2018 |
| Two, warm                     |    290 |  484 |    1087 |
| One after peer loss, 382 cold |    275 |  584 |    1018 |
| One, warm                     |    337 |  493 |     992 |

Exact ranges and full objects survived the loss of a data-bearing volume. This run exercised image tiles on loopback. It cannot establish physical wall capacity or eliminate the Windows transport issue below.

On Windows the SeaweedFS exercise completed 768 logical tile requests per burst with `BUN_CONFIG_MAX_HTTP_REQUESTS=128` on the load generator. Uncapped runs were intermittent. One diagnostic run recorded 112 connection refusals out of 768 immediately after losing a gateway. The surviving process stayed up. The failure occurred before HTTP, so the tile cache counters alone cannot explain it.

By default the test issues raw requests and reports failures without retrying. Set `VIZZY_WARM_BURSTS=5` for five more warm rounds on the survivor. Set `VIZZY_TILE_RETRY=1` to use the foreground client's one jittered retry on transport failure within the original deadline. Initial failures are reported separately. The retry run completed all rounds locally without an initial refusal. Unit tests cover recovery, cancellation, denial and persistent failure. Reproduce that step with separate load generators and real load balancers before choosing production concurrency limits. The capped run does not establish capacity for 768 simultaneous connections.

## Restoring a programmable project in a disposable fixture

Set `VIZZY_TEST_MONGO` to a disposable replica set, then run from the checkout root with a verified SeaweedFS 4.57 binary and Git installed.

```sh
bun --no-env-file --conditions=production apps/web/tools/seaweed-smoke.ts /path/to/weed --archive-only
```

This starts a local master, filer and three volumes, creates separate source and destination databases and buckets, and checks a named branch and its Git history, a release pointer, stored media manifest, original bytes, one tile and a wall partition. It checks an invalid digest, a mismatched configuration key and attempts to restore over existing data. The release record and media sample are fixture data. Rehearse actual Gallery playback and pending schedules on an isolated restored installation before relying on the procedure in production.

## Offline application archive

Use a trusted, access-restricted backup host with Bun and this checkout. Stop all gateways, workers and other writers, including maintenance jobs. Confirm the source DB name and bucket, set SERVER_DATABASE_URL and the server-only S3 variables in the process environment, and allow bucket listing and reads. The flag below records operator confirmation. It does not stop writers.

```sh
export VIZZY_WRITERS_STOPPED=yes
bun --no-env-file apps/web/tools/storage-archive.ts backup /secure/vizzy-copy
```

Keep the printed SHA-256 digest separately from the archive. Protect both the directory and its transport. The archive contains the application database, including potentially sensitive records, and the current objects of the dedicated bucket. It does not include deployment secrets such as SERVER_CONFIG_ENCRYPTION_KEY. Escrow these separately. Keep the source offline until successful completion. A failed export lacks a trusted final digest. Retry into a new directory.

For recovery, use **an empty database and empty bucket**. Supply the destination SERVER_DATABASE_URL, S3 values and the original SERVER_CONFIG_ENCRYPTION_KEY. Give the recovery account permission to create collections, indexes and objects. Keep writers stopped.

```sh
bun --no-env-file apps/web/tools/storage-archive.ts restore /secure/vizzy-copy "$EXPECTED_DIGEST"
```

Restore verifies the manifest and payloads before writes, re-reads each restored object, and checks collection counts. The encrypted storage.s3 record, if present, is re-encrypted with destination settings. Other encrypted configuration entries must decrypt with the original key. A failure after writes can leave partial data. Start over with fresh empty targets. Before directing traffic there, provision isolated gateways, inspect restored schedules, external feed grants and pending tasks, and verify representative releases, Git refs, media and wall checkpoints. Reconcile external side effects separately.

This is a logical offline backup of ordinary application collections and current object bytes. It does not preserve S3 versions, object metadata, bucket policies, database users, custom host files, in-progress local uploads or SeaweedFS internals. Views, capped collections, time-series collections and text indexes require separate procedures. The database snapshot must fit the available MongoDB snapshot window. Storage is checked against a second listing. There is no distributed point-in-time transaction spanning S3 and MongoDB.

## Restart a disposable installation

Run from an isolated Linux checkout with the [workspace acceptance prerequisites](WORKSPACE_STAGING.md) and SeaweedFS 4.57 with `weed mini` on PATH. Use the local replica set URI for your disposable test host.

```sh
VIZZY_TEST_MONGO='mongodb://127.0.0.1:37018/?directConnection=true' bash tooling/testing/workspace-acceptance.sh --restore
```

The script builds Vizzy, starts temporary loopback SeaweedFS with two buckets and seeds a random database. It publishes and rolls back a release through two gateways. Both gateways exit before the script marks one scheduled task overdue and makes the fixture visible to the test Gallery. The archive digest is passed to the offline restore into another random database, an empty bucket and a fresh application directory. The script starts two new gateways without reseeding and requires checkpoint advancement, readable pinned source, a Gallery launch of the original commit, rendered slide content and its embedded controller. It removes the test databases and temporary storage on exit.

The harness sends two authenticated requests inside the user activity throttle window. After both gateway processes have exited, it checks that MongoDB has the final update before taking the backup. It allows ten seconds per pair and fails the rehearsal on a forced exit or a nonzero status. In the local rehearsal both gateways exited in two seconds before backup and the restored pair exited in one second. Long transcodes and live traffic require their own shutdown budget.

Use an exclusive checkout because the UI seed replaces local harness manifests. Reserve ports 29482–29487 and the SeaweedFS companion ports. This checks application recovery with the original keys, binaries and local replica set available. It does not exercise key loss, failure of the entire host, replicated volume recovery or a production-size archive.
