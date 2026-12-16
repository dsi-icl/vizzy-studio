# Workspace media

## Authoring

Use [the SDK asset API](../packages/sdk/README.md#one-asset-api-sdk-05) in elements, slides, application screens and controllers. Studio's **Code → Linked media** panel lists both sources for the selected branch.

| Source          | Reference in code       | Stored identity              | Published content                                  |
| --------------- | ----------------------- | ---------------------------- | -------------------------------------------------- |
| Project upload  | `library/branding/logo` | Upload ID in branch settings | Reviewed media index, including available variants |
| Repository file | `assets/coast.geojson`  | Git path                     | UTF-8 bytes from the reviewed revision             |

Create and organise uploads in **Assets**. A virtual folder is optional metadata. Moving an item leaves its ID and storage key unchanged. Only uploads owned by this project can be linked. Public catalogue items are excluded. In **Linked media**, link, replace or unlink uploads. The name after `library/` can contain letters, digits, underscores, hyphens and slash-separated segments. A branch supports 100 links. These links are stored alongside schedules in versioned MongoDB settings. They are never inferred from filenames or committed as a configuration file.

Every browser entry in the build can read all linked items. Review that list before publication. An application copied to another project can reuse its paths and link them to different uploads. Git files stay in Git. Push never imports them into the library or generates variants. Workspace validation applies to the imported Git tree. Existing pack limits are not a check of every historical file.

## Review and playback

The media worker streams the original, poster and available renditions after processing and records SHA-256 hashes per 1 MiB part. A WebP upload can supply its own full-size rendition. Video widths describe the poster. The worker stores an immutable manifest in project object storage and saves its digest and version on the MongoDB asset record. Moving an upload between folders leaves its manifest intact.

Existing uploads are indexed automatically, newest first, in passes of up to 20 per worker. Each worker scans one upload at a time. MongoDB leases renew every 30 seconds and expire after two minutes. An unavailable file delays another attempt by five minutes. Check the media worker logs for the upload ID if indexing stays incomplete. A failed processing job needs to be resolved before the upload can be indexed.

Preview, review and pinning read the asset record and manifest only. Missing, hidden, deleted, processing or unindexed uploads block a new build. Retry after indexing completes. Multiple aliases share one manifest. Restoring a branch copies bindings. A subsequent build resolves those IDs again. Replace media by linking a new upload and reviewing it. Storage changes outside Vizzy can go undetected until playback.

At playback the host checks the existing preview or wall and controller authorisation before resolving metadata or content. The SDK receives metadata without internal storage names. The host reads the selected byte ranges and verifies hashes before delivery. An unknown path, undeclared width, changed version or mismatched content fails. Moving an upload or soft-deleting it does not remove the pinned files. Pins do not back up the bytes. Preserve upload records, files, derivatives, workspace objects and release records together. Physical deletion or overwriting files can make an old version unavailable.

The local shell uses an explicit browser message channel to Studio. Studio opens a trusted loopback URL and shares reads of the selected branch snapshot. The local workspace receives no Studio session or Git password. Disconnect closes future reads. Files already delivered can remain cached until the preview closes. The same SDK runs in local and production sandbox frames.

## Limits and follow-up

- URL resolution assembles the chosen file as a Blob inside a frame. This supports images, fonts and modest video files. Large videos need a separately scoped streaming transport with seek support and shared caching before wall-scale use.
- For tiled uploads, `(await asset(path)).tiles` exposes `grid(z)` and `get(z, x, y, { prefetch })`. The host validates the pinned source and bounds, then uses the same WebP cache and priority queue as the native renderer. Tiles rely on immutable source IDs, without individual manifest hashes. Applications handle viewport selection, rotation, drawing and decoded image lifetime.
- The JSX helper upgrades images when their measured display width grows. Animated transforms alone do not necessarily trigger resize events. Custom renderers should calculate physical width using the transformed image axis before clipping, and retain the current image until an upgrade is ready.
- Original dimensions depend on available image headers. No font analysis or video probing runs during build. Video duration is optional upload metadata. The SDK does not invent missing fields.
- Current checks cover an upload, folder moves, local connection, Git text and JSON, resolution selection, release review, restoration and soft deletion. Physical-wall throughput and media retention under storage maintenance need staging validation.

## Upload receipts and readiness

The upload dialog and upload link show transfer progress, then finalisation. A receipt reports the outcome at the end of that request. A missing receipt header means only that the transfer succeeded. A link holder has no extra permission to watch project assets. In Studio, open Media to follow processing. The project and admin libraries refresh pending items. The library and picker block playback and placement of unfinished standard media. A tiled image may expose its editable bounded preview earlier.

With blocking processing the final upload request can wait for the worker. With asynchronous processing the server records the pending asset and the worker publishes outputs before completion. Known-duration video can show a percentage through 99%. Unknown-duration jobs show their stage. A terminal failure is distinct from a queued retry. Direct Studio placement keeps the editable draft until the asset is ready. On a timeout, check Media before uploading again. Processing completion and SDK index availability are separate milestones.

The acceptance harness runs `apps/web/tools/media-readiness.ts` against a disposable Mongo database. It covers terminal failures, pending retry, worker completion racing the upload record, missing output and recovery. It uses synthetic bytes and does not test decoder compatibility. With shared object storage, PATCH parts are immutable objects under `upload-parts/`. MongoDB accepts only one writer per offset and tracks pending keys before upload. A different gateway can resume via HEAD and PATCH at the same URL while the accepted transfer is active. The last gateway assembles a local temporary input and needs enough free space for the original. Local storage deployments retain the file backend.

### Upload links and accepted transfers

An upload link allows new files to start for 15 minutes. Once Vizzy accepts a file, it can keep transferring for as long as needed with less than 24 hours between chunks. Expiry of the link does not interrupt a large upload. Closing the dialog releases the link after pending local uploads finish. Keep the browser tab open. Cancelling one file leaves the others running.

Explicit revocation stops unfinished transfers associated with that link across gateways, even after the link has expired. The final asset insertion and the acceptance check share a MongoDB transaction. If insertion wins, revocation leaves that asset intact. Revocation does not undo processing work already submitted.

MongoDB stores each acceptance in `uploadAcceptances` by Tus upload ID. Successful completion and cancellation remove it. A TTL index clears abandoned records. No backfill is required. Transfers started on an older gateway still require an unexpired grant, so drain those before upgrading. Upgrade all gateways together before relying on the new behavior.

### Resuming a transfer

On HTTPS or localhost, reopen the dialog or obtain a fresh link and reselect the same file from the same browser profile. A random local identifier and a bounded-memory digest of the full file, name and upload kind identify a pending transfer. The server requires a valid grant for the same project and uploader. No file bytes, grant or upload URL are saved in browser storage by recovery. Local file storage, disabled storage and unavailable Web Crypto fall back to a new transfer. A pending final write is reserved for two minutes and renewed every 30 seconds. After interruption, reselect to replay the last part. An existing asset for that upload is acknowledged. Completed sessions and expired temporary parts are excluded.

Media workers sweep unused temporary objects after 24 hours of inactivity. Successful finalisation shortens this to one minute. Cleanup excludes permanent library objects, workspace objects and release pins. Use the offline procedure below for eligible permanent uploads. Interrupted finalisation needs operator review if the media already appears in the library.

Run `bun --no-env-file --conditions=production apps/web/tools/shared-uploads.ts` with VIZZY_TEST_MONGO and the VIZZY_S3 settings pointed at disposable loopback MongoDB and S3 services. The harness creates a temporary database, races two Tus servers, resumes on a fresh instance and verifies expiry, revocation, independent cancellation, transactional rollback, local file transfers and cleanup.

## Re-encoding a project video

New uploads use the [wall encoding settings](../apps/web/src/lib/jobs/videoEncoding.ts). The native player remains in use. Encoding does not change existing MP4s or republish slides.

1. In the project asset library, open **Upload assets**. Select **Keep video originals for future encoding** before choosing local videos. It is off by default. This option applies to files selected in this dialog only. Direct editor placement, QR uploads and public assets keep their previous behaviour.
2. Wait for processing. Retained originals consume their full upload size in addition to the MP4, poster and variants. Shared storage uses `video-inputs/`. Local storage uses `.video-inputs/` below the asset directory. Include this directory in local backups. Original videos can contain audio and metadata stripped from the MP4.
3. As an administrator, open **Admin → Processing** and filter for completed video jobs. Identify the original job by filename and job ID. Select **Re-encode copy** and confirm. Access to the current storage pool and the original input is required. Older workers normally removed successful inputs. For an unavailable original, upload the source file again from your archive. Updating the worker does not reconstruct lost originals.
4. A new processing job creates a separate library asset ending in **(re-encoded)**. The job and asset are committed together with the audit record. Requests use the original job ID and the encoder options to deduplicate repeat clicks. Use **Retry** on a failed replacement job. For another profile start from the original job.
5. Compare the copies, replace placements or library bindings deliberately, then review and publish. Existing URLs, releases and wall bindings stay unchanged. The normal offline [retirement procedure](#offline-upload-retention) removes the original with its owning upload once eligible. Do not remove raw objects directly.

Deploy matching versions to all workers and gateways before opting into retention or re-encoding. An old worker may delete the input after completion. This feature does not automatically re-encode the library.

## Offline upload retention

Indexed standard and ready tiled project uploads have a 30-day minimum retention period after soft deletion. Nothing expires automatically. This maintenance command handles one upload ID at a time. Run from the repository root in the same resolved database and storage environment as the gateway. The first command is read-only.

```sh
bun --conditions=production apps/web/tools/retire-upload.ts ASSET_ID
```

For a read-only inventory run `bun --conditions=production apps/web/tools/retire-upload.ts --inventory`. Append the last upload ID to resume after that ID. The output is one JSON record per tombstone. Records younger than 30 days show `retained`. Older records show `blocked`, `review` or `inspection-failed`. An inspection failure also sets a nonzero exit code. The media byte count excludes pyramid tiles. A review result is only a candidate for the per-upload procedure. The inventory never issues a removal token or deletes data. It scans serially and can be expensive on a large library.

Check the database, destination, project, file list and blockers. The scan reads all canvas revisions, branches, current workspace sources, Yjs records, signage, walls, other uploads, unfinished jobs and the project's immutable release bundles. It verifies each indexed file in 1 MiB parts. A missing bundle or mismatched file stops processing. A literal reference can conservatively block retirement even in comments or an inactive branch. Any current wall preview blocks removal. Expect substantial I/O.

Stop **all** gateways, workers, scheduled writers and other maintenance before changing anything. Keep them stopped through completion or recovery. The command cannot enforce this externally. Run the report again and choose one operation.

- To undo a soft deletion, use `bun --conditions=production apps/web/tools/retire-upload.ts ASSET_ID --offline-restore PLAN_TOKEN`. This preserves the original ID and works during the retention period and with references. It refuses a partially removed upload.
- For permanent removal, first confirm that no retained backup, external consumer, detached Git history or other database needs the files. Ensure exclusive use of the storage namespace. These dependencies cannot be discovered automatically. Use `bun --conditions=production apps/web/tools/retire-upload.ts ASSET_ID --offline-backups-cleared PLAN_TOKEN` only after that review. The token binds the database name, destination, upload, deletion timestamp and manifest. The command repeats the checks. It removes the original, poster and indexed variants, then transactionally removes the library row and OCR and records completion. After an interruption repeat the same command with the same environment. Only an existing matching pending receipt permits missing files.

For tiled uploads the report verifies the version-one source ID, job ownership, dimensions and pinned grid. It checks local MBTiles coverage or individual S3 object sizes. Per-tile content hashes are unavailable. The operation removes the local archive and preview copy or deletes only the exact S3 XYZ keys. It also removes the indexed original and library preview. Interrupted removal resumes against the same plan. S3 workers isolate each new attempt and clean up on success or handled failure. After a hard stop, inspect leftover .tile-attempt-* directories with workers stopped. Older scratch copies still require separate cleanup. Pyramids over one million tiles and other naming schemes are refused.

For a standard, finished, soft-deleted project upload with no index, run the same tool with ASSET_ID --offline-index, then inspect again. It hashes current bytes, records the operator and preserves the tombstone. It cannot prove what the original upload contained.

For a self-contained S3 backup use ASSET_ID --offline-verified-backup PLAN_TOKEN DIRECTORY DIGEST after the same external review. The tool verifies the logical archive digest and every file checksum and requires entries for each planned media and tile key. Use the digest recorded separately when backing up this database immediately before maintenance. This verifies archive integrity and key coverage. It cannot identify external backup holds or guarantee database correspondence from the keys alone.

The command excludes public, hidden, failed, unindexed and legacy nonstandard uploads. It retains workspace objects including manifest metadata, Git history, audit and purge receipts. It does not clean replicas, old bucket versions, backups, external caches or worker scratch files. Treat those as separate retention domains.

With Node 26+ on PATH run `bun --conditions=production apps/web/tools/test-retirement.ts` with a disposable loopback VIZZY_TEST_MONGO replica set. Providing loopback VIZZY_S3 settings additionally exercises shared storage and interrupted removal. Test data uses unique IDs.

## Suggest library links

Upload files named like scene__mesh.bin and scene__index.bin in the asset library. In Linked media, review the suggested paths and choose **Link listed uploads**. The branch settings save together and affect the next build. Existing bindings, ambiguous paths and unfinished uploads are skipped. This convention is optional and media stays outside Git.
