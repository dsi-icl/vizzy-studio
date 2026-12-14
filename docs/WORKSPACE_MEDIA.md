# Workspace media

## Authoring

Use [the SDK asset API](../packages/sdk/README.md#one-asset-api-sdk-05) in elements, slides, application screens and controllers. Studio's **Code → Code assets** panel lists both sources for the selected branch.

| Source          | Reference in code       | Stored identity              | Published content                                  |
| --------------- | ----------------------- | ---------------------------- | -------------------------------------------------- |
| Project upload  | `library/branding/logo` | Upload ID in branch settings | Reviewed media index, including available variants |
| Repository file | `assets/coast.geojson`  | Git path                     | UTF-8 bytes from the reviewed revision             |

Create and organise uploads in **Assets**. A virtual folder is optional metadata. Moving an item leaves its ID and storage key unchanged. Only uploads owned by this project can be linked. Public catalogue items are excluded. In **Code assets**, link, replace or unlink uploads. The name after `library/` can contain letters, digits, underscores, hyphens and slash-separated segments. A branch supports 100 links. These links are stored alongside schedules in versioned MongoDB settings. They are never inferred from filenames or committed as a configuration file.

Every browser entry in the build can read all linked items. Review that list before publication. An application copied to another project can reuse its paths and link them to different uploads. Git files stay in Git. Push never imports them into the library or generates variants. Workspace validation applies to the imported Git tree. Existing pack limits are not a check of every historical file.

## Review and playback

A build looks up each linked ID in the project. Missing, hidden, deleted or unready tiled uploads block a new build. For ordinary images the build uses the sizes recorded by the media processor at review time. Wait for processing to finish to include all widths. A WebP upload may itself be the full-size representation. A video's image sizes describe its poster. Deep-zoom metadata includes tile size, maximum zoom and format. The existing tiled renderer remains separate.

The gateway streams each selected file and records SHA-256 hashes per 1 MiB part. This adds storage reads to review and pinning, proportional to the total linked bytes. It stores the small index by digest and includes its identity in the build. File contents stay in the configured media storage. Multiple aliases for the same upload share an index. Pinning rebuilds and checks the artifact. Changes in the media or bindings require fresh review. Restoring a presentation branch copies the pinned bindings. A new build resolves those IDs again.

At playback the host checks the existing preview or wall and controller authorisation before resolving metadata or content. The SDK receives metadata without internal storage names. The host reads the selected byte ranges and verifies hashes before delivery. An unknown path, undeclared width, changed version or mismatched content fails. Moving an upload or soft-deleting it does not remove the pinned files. Pins do not back up the bytes. Preserve upload records, files, derivatives, workspace objects and release records together. Physical deletion or overwriting files can make an old version unavailable.

The local shell uses an explicit browser message channel to Studio. Studio opens a trusted loopback URL and shares reads of the selected branch snapshot. The local workspace receives no Studio session or Git password. Disconnect closes future reads. Files already delivered can remain cached until the preview closes. The same SDK runs in local and production sandbox frames.

## Limits and follow-up

- URL resolution assembles the chosen file as a Blob inside a frame. This supports images, fonts and modest video files. Large videos need a separately scoped streaming transport with seek support and shared caching before wall-scale use.
- The SDK exposes deep-zoom metadata and the preview when present. A dedicated tile renderer would need to reuse the existing visible-tile scheduling, zoom selection and rotation-aware clipping. Avoid requesting the original as a substitute for a tile pyramid.
- The JSX helper upgrades images when their measured display width grows. Animated transforms alone do not necessarily trigger resize events. Custom renderers should calculate physical width using the transformed image axis before clipping, and retain the current image until an upgrade is ready.
- Original dimensions depend on available image headers. No font analysis or video probing runs during build. Video duration is optional upload metadata. The SDK does not invent missing fields.
- Current checks cover an upload, folder moves, local connection, Git text and JSON, resolution selection, release review, restoration and soft deletion. Physical-wall throughput and media retention under storage maintenance need staging validation.
