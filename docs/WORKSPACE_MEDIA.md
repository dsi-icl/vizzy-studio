# Library uploads and Git assets

## Current behaviour

Studio stores each upload as an asset record with a stable ID. Its file lives in the configured media storage, which can be local or S3-compatible storage such as SeaweedFS. A virtual folder is optional metadata on that record. Moving an upload does not rename the stored file, change the asset ID or write to Git.

The workspace already accepts UTF-8 files under `assets/` and pins them in the build. The SDK reads them with `asset(path)` or `assetChunks(path)`. These are useful for GeoJSON, CSV, SVG source or shader text. See [workspace limits](../packages/sdk/README.md). The current Git tree check alone does not establish what is in older Git history.

## Proposed asset browser

Show two sources in the project Assets tab. Leave each item in its original system.

| Source  | Identity                               | Editing                       | Release                                      |
| ------- | -------------------------------------- | ----------------------------- | -------------------------------------------- |
| Library | Stable project asset ID                | Upload and organise in Studio | Resolve the ID to an immutable media version |
| Git     | Source branch and path under `assets/` | Edit in Code or a checkout    | Use the reviewed commit and file digest      |

Read the Git listing from the selected source tree. Show the branch, commit and draft status. Keep Git entries read-only in Assets and offer **Open in Code**. A branch switch changes only the Git listing. Do not add rows to the uploads collection on push. Identical names, folders and even identical file contents do not imply the same logical asset. Never automatically replace a library item from a Git push or export uploads on clone.

## Proposed library lookup

1. In Studio, choose an upload and use **Copy SDK reference**. For reusable elements, use an asset picker parameter so the designer can supply a different upload per instance. Persist the selected ID in the presentation. A direct reference in source is also possible.
2. Use a separate SDK operation such as `await mediaUrl(assetId)` for uploaded media. Keep `asset('assets/coast.geojson')` for Git text. Display paths such as `Films/Intro.mp4` are labels. Renaming or moving them must never require a source edit.
3. Record explicit dependencies in Studio for code-only references. Include picker values in the review. Arbitrary dynamic IDs cannot be discovered reliably by scanning TypeScript. Only declared and reviewed assets should resolve during playback.
4. For another project, show unmatched IDs and let an editor map them to local uploads in Studio. Store this mapping in project configuration. Do not infer access to the original project from possession of its ID. Local Vite preview can use developer-supplied sample media.

## Release and playback contract

Review should resolve each dependency against project permissions and readiness. Capture the selected ID, immutable object version or digest, MIME type, size and any required derivatives in the reviewed artifact. Replacing a file creates a new version. A change between review and publication requires fresh review. Bind the media manifest to the same release as the code and slide revision.

The SDK should resolve through the host for the active release. The current sandbox permits data images only and has no video source. Playback needs a narrowly scoped delivery mechanism that supports video range requests, caching and wall or controller authorisation. Avoid returning raw storage paths, permanent public links or embedding video bytes in the workspace RPC. Validate the binding on the server. A media ID alone grants no access.

Retain versions needed by published and restorable releases. Removing a library entry should hide it from new selections and preserve existing pins. A forced administrative revocation should fail explicitly. Never silently substitute another upload with the same filename.

## Choosing image sizes

**Current implementation.** The [image processor](../apps/web/src/lib/serverAssetUtils.ts) generates WebP widths of 50, 200, 800, 1600, 2400 and 3200 pixels below the source width and records the full width. A WebP source can itself be the full-size file. [ProjectImage](../packages/ui/components/project-image.tsx) measures physical display width but currently omits its supplied sizes when calling the selector. [KonvaStaticImage](../apps/web/src/components/KonvaStaticImage.tsx) estimates display width from layer width and horizontal scale. The existing file endpoint can fall back to a smaller available file. These paths do not yet provide a common release-aware selection policy.

**Proposed contract.** Give each image one logical asset ID. Pin the complete set of available renditions in its immutable version. Record actual width, height, MIME type and immutable storage identity for each rendition. Store this once per version, shared by releases. Include the original and any preview, and a versioned tile source descriptor for deep zoom. Do not create one library item per width. Never synthesize filenames in developer code.

- For a standard image, the SDK image component should resolve the ID using the rendered image size, crop and effective device scale. Pick the smallest available width meeting the physical pixel requirement, capped at the largest available. For example a 600 CSS pixel image at 2× needs 1200 pixels, so use 1600 when 800 and 1600 are available. Do not multiply by device scale again when the renderer already reports physical pixels.
- For a rotated layer, measure the transformed image axes before viewport clipping. The width of the axis-aligned bounding box or the sliver visible on one screen gives the wrong sampling density. Keep the previous image visible while loading an upgrade and delay downgrades during gestures. Use the same selector in Studio, preview and playback.
- For a wall-spanning deep-zoom image, reuse the existing visible-tile scheduler at the appropriate zoom level. Each screen requests only its visible area plus bounded prefetch. Pin the pyramid revision and geometry, without enumerating every tile in the release. A plain image URL can provide a preview, but cannot replace the tiled renderer.
- For SVGs use the vector resource. Keep video playback separate from poster selection. A poster can have image variants. The video needs a stream with range support. Fonts use their own files.
- Allow explicit width in physical pixels for custom renderers, for example `await mediaUrl(id, { width: 1200 })`. An explicit original request should be distinct from automatic display sizing. Resolve only within the pinned set. If a rendition is unavailable, use another pinned rendition and report the problem. Never switch to a later upload.

## Acceptance checks before enabling playback

- Move an upload after review, then publish and restore without changing the selected bytes.
- Replace an upload, review the change, and verify that two releases play their respective versions.
- Reject missing, unready, unauthorised and undeclared references. Confirm that another project must explicitly rebind an unmatched ID.
- Switch branches with conflicting filenames and verify that neither upload records nor unrelated slide references change.
- Validate Git size and content policy across incoming history, including a file added then deleted before push.
- Exercise seek, reconnect, cache reuse and access expiry on a multi-screen wall.
