# Vizzy Studio

[Install, upgrade or recover Vizzy](docs/OPERATIONS.md) · [Permission model](docs/PERMISSIONS.md) · [Configure roles](docs/ROLES.md) · [Release candidate checklist](docs/STUDIO_RC.md)

[Live editing, programmable backgrounds and custom controllers](docs/STUDIO_LIVE.md)

Collaborative, multi-tenant presentation system for large video walls.

Vizzy Studio lets multiple users edit decks in real time and publish synchronized output to distributed wall nodes. The platform is optimized for low-latency editing, fast wall playback, and commit-based versioning.

## Start developing

For a new checkout install Bun 1.4.5, Node.js 26, Git and Docker Compose, then run

```sh
bun install --frozen-lockfile
bun run dev:local
```

Open the [local sandbox](http://localhost:3670/dev) for preconfigured walls, Gallery projects and development accounts. Follow the [development guide](./docs/DEVELOPMENT.md) for seeded accounts, the local inbox, worker, Linux execution and test commands. Studio and the media worker run on the host. Compose provisions development MongoDB, SeaweedFS and Mailpit. The managed local server uses disposable Linux Docker guests for programmable builds and execution on Windows, macOS and Linux. Use `bun run dev:stop` after stopping the local processes.

Already have a Vizzy project? Use [the author workflow](./docs/DEVELOPMENT.md#create-and-preview-a-project). For implementation and acceptance status see [Integration status](./docs/INTEGRATION_STATUS.md).

## Programmable presentations

[Persistent services](./docs/PERSISTENT_SERVICES.md) can collect data before a wall launches. The published default stage selects one immutable VFS source for every service in a project.

For SDK maintainers, see [publishing to npm and GitHub Packages](./docs/SDK_RELEASE.md).

Start with the [workspace filesystem conventions](./packages/sdk/README.md#workspace-layout) and [local preview](./packages/sdk/README.md#local-preview). The SDK provides the wall simulator. Projects supply the screen, controller and backend code. See [workspace staging](./docs/WORKSPACE_STAGING.md) for Git, release review and deployment checks.

Local previews and Studio share the [workspace compiler](./packages/sdk/compiler.js) and [SDK runtime](./packages/sdk/index.js).

- **Local development** mounts [the SDK Vite plugin](./packages/sdk/vite.js) at `/`, `/wall` and `/controller` under the Vite base. Use `shell: false` to keep a host homepage and open `/__vizzy/` instead. The [standalone CLI](./packages/sdk/playground.ts) remains available for checkouts without Vite. Both use the [same preview page](./packages/sdk/playground.html) with one or two controllers.
- **Studio release review** loads the SDK runtime as raw source in [the workspace compiler](./apps/web/src/server/workspace/build.ts). The isolated Bun build resolves the SDK and project modules. [ReleaseReview](./apps/web/src/components/ReleaseReview.tsx) displays the compiled artifact through [WorkspaceFrame](./apps/web/src/components/WorkspaceFrame.tsx). The local development middleware is excluded from production. See [routing, permissions and audit](./docs/WORKSPACE_STAGING.md#routing-permissions-and-audit).

## Architecture Docs

- [Two-balancer rehearsal](./docs/CLUSTER_STAGING.md#test-a-worker-partition-and-two-round-robin-balancers) tests non-sticky routing, gateway retirement and service takeover on disposable infrastructure.
- [Deploying Vizzy with APT](./docs/DEBIAN.md) covers signed releases, rootless Podman setup, activation and rollback.

- [Staging the cluster](./docs/CLUSTER_STAGING.md) covers discovery, wall routing, signage failover, shared Portal grants, Yjs and job recovery tests.

- [Architecture Overview](./docs/ARCHITECTURE_OVERVIEW.md): high-level system structure, ownership boundaries, and onboarding path.
- [Realtime Protocol](./docs/REALTIME_PROTOCOL.md): `/bus` and `/yjs` transport/message semantics.
- [Bus Piping](./docs/BUS_PIPING.md): detailed topology for the realtime bus, scope model, YJS co-bus integration, and naming/refactor proposals.
- [Gallery State Machine](./docs/GALLERY_STATE_MACHINE.md): current gallery card/dialog transitions, sync semantics, and refactor direction.
- [README.md](./README.md): high-level project overview and contributor onboarding.

## What It Does

- Real-time collaborative editing of slide-based decks
- Multi-endpoint runtime with specialized clients:
    - `editor`: authoring UI
    - `wall`: render node
    - `controller`: wall binding/orchestration
    - `gallery`: presentation-aware public control/listing surface
- Commit graph with mutable head + immutable snapshot history
- Asset pipeline for image/video upload, processing, and live broadcast to editors

## Tech Stack

- [Turborepo](https://turborepo.com/) + [bun](https://bun.sh/)
- [React 19](https://react.dev) + [React Compiler](https://react.dev/learn/react-compiler)
- TanStack [Start](https://tanstack.com/start/latest) + [Router](https://tanstack.com/router/latest) + [Query](https://tanstack.com/query/latest) + [Form](https://tanstack.com/form/latest)
- [Vite 8](https://vite.dev/) + [Nitro v3](https://v3.nitro.build/)
- [Tailwind CSS v4](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/) + [Base UI](https://base-ui.com/) (base-maia)
- [MongoDB](https://www.mongodb.com/)
- [Better Auth](https://www.better-auth.com/)
- [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) + [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html)

## Repository Layout

```sh
├── apps
│    ├── agent                  # Deployment CLI and rootless execution supervisor
│    └── web                    # TanStack Start web app + Nitro websocket routes
├── packages
│    ├── sdk                    # Presentation SDK, compiler and Vite playground
│    ├── runtime-protocol       # Gateway and execution guest protocol
│    ├── auth                   # Better Auth
│    ├── db                     # MongoDB
│    ├── emails                 # Template for emails
│    └── ui                     # shadcn/ui primitives & utils
├── tooling
│    └── tsconfig               # Shared TypeScript configuration
├── turbo.json
├── LICENSE
└── README.md
```

## Core Runtime Architecture

### 1) WebSocket Bus (`apps/web/src/addons/routes/bus.ts` + `apps/web/src/lib/busState.ts`)

- Tracks peers by role (`editor`, `wall`, `controller`, `gallery`)
- Interns `(projectId, commitId, slideId)` into numeric `ScopeId`
- Maintains in-memory scope layer state for fast relay/hydrate
- Runs periodic loops:
    - VSYNC sync loop for active videos
    - Autosave loop for dirty scopes
    - Stale-peer reaper loop
- Broadcast bridges:
    - `__BROADCAST_EDITORS__` for processing progress
    - `__BROADCAST_ASSET_ADDED__` for newly created assets
    - `__BROADCAST_WALL_BINDING_CHANGED__` for server-side bind/unbind mutations
    - `__BROADCAST_PROJECT_PUBLISH_CHANGED__` for publish/unpublish propagation to gallery peers

For full flow maps (bind/unbind, hydrate, scope internals, YJS bridge path), see [PIPING](./docs/BUS_PIPING.md).

### Gallery WS Migration (WIP)

- `gallery` socket scaffolding is now available via `apps/web/src/lib/galleryEngine.ts`.
- Initial `/bus` handshake support for `specimen: 'gallery'` and `gallery_state` snapshots is in place.
- Implemented over WS:
    - bind override approval flow for editor bind requests
    - publish/unpublish live feed
    - admin/gallery wall bind/unbind propagation
- Remaining migration work is mostly UX-level data shaping and removing residual query polling paths.
- Gallery dialog sync uses separate UI intent signals:
    - `forceCloseSignal`: synced close for connected cards on wall unbind (applies to fullscreen/minimized).
    - `forceCloseMinimizedSignal`: live-session transition helper to close minimized cards while fullscreen cards are demoted to expanded.
      These are intentionally separate because unbind and live-transition flows require different state transitions.
- Full transition contract is documented in [Gallery State Machine](./docs/GALLERY_STATE_MACHINE.md).

### Gallery, controllers and the Portal API

Gallery obtains a short-lived grant for the active wall launch. The host handles renewal and presents the grant when loading the project or slide controller. The inner programmable frame communicates over a private message port and receives no Portal credential. Standalone screens and controllers use device enrollment. See [grant scope, revocation and audit](./docs/WORKSPACE_STAGING.md#gallery-grants-and-the-sdk).

### 2) Editor State (`apps/web/src/lib/editorStore.ts`)

- Zustand store for layers, slides, selection, and tool state
- Handles optimistic updates and server synchronization
- Uses throttled layer update sends to reduce network chatter

### 3) Upload Pipeline (`apps/web/src/routes/api/uploads/$.ts`)

- Tus upload ingestion
- Media type detection and post-processing
- Image path:
    - Copy original
    - Blurhash compute
    - WebP size variant generation
- Video path:
    - FFmpeg transcode to MP4
    - Preview frame extraction
    - Blurhash + variant generation from preview
- Inserts asset metadata and broadcasts to active editors

### Media Processing Isolation Plan (Staged)

- Goal: isolate CPU-heavy media work (`sharp`, `ffmpeg`) from web request handlers, while preserving current UX and protocol behavior.
- Phase 1 contract: `STRICT_BLOCKING=true` by default.
    - Meaning: upload response still waits for processing completion (same behavior as today).
    - Reason: avoids changing editor assumptions about immediate asset readiness during initial isolation rollout.
    - Future direction: optional async mode (`202 Accepted`) once editor/runtime supports pending assets and progressive metadata hydration.
- Job state model: hybrid persistence + signaling.
    - Persistent truth in DB (job lifecycle, retries, recovery after restarts).
    - Pub-sub for low-latency progress/completion events between processes.
    - Rationale: pub-sub alone is fast but not durable; DB alone is durable but noisier for live signaling.
- Timeout policy for long video processing:
    - Use inactivity timeout based on last progress heartbeat, not absolute wall-clock job duration.
    - Long-running transcodes are valid; only fail when no progress has been observed for the configured stale interval.
- Architectural note for async pipeline adoption:
    - Fully asynchronous media processing implies layers may exist before complete asset metadata is ready.
    - We likely need a cleaner separation between layer content and asset metadata/progress state.
    - Potential outcome: keep commit `content.slides[*].layers` lean and fetch/enrich asset metadata via dedicated asset state paths.
- Hardening next steps:
    - Add maintenance controls for `jobs` retention (TTL or scheduled prune) so completed/failed rows do not grow unbounded.
    - Harden retry classification and stale-job recovery policy (transient vs permanent failures, deterministic multi-instance behavior, clearer user-facing errors).
    - Replace direct `url` fields in image/video/web layers with stable asset pointers (for example `assetId`).
    - This prevents metadata duplication across layers (including variant sizing and blurhash concerns), improves file lifecycle management, and keeps commit payloads lean.

### 4) Persistence and Versioning

- Projects, commits, assets in MongoDB
- Mutable HEAD commit used for active editing/autosave
- Manual save creates immutable snapshot and advances chain pointer
- Slide metadata updates persist independently from layer payloads

## Data Model Notes

- `projects`: ownership/collaborators, `headCommitId`, `publishedCommitId`
- `commits`: graph nodes with `parentId`, `content.slides[*].layers`
- `assets`: media metadata, URLs, preview/blurhash, variants, visibility

## Local Development

Use [local setup](./docs/DEVELOPMENT.md) for a new installation. The commands below also support existing manually configured environments.

### Commands

- Install deps: `bun install`
- Run all dev targets: `bun run dev`
- Run web only: `bun run dev:web`
- Lint: `bun run lint`
- Format: `bun run format`
- Quality checks: `bun run check`
- Build web (generates legal notice artifacts): `bun run --filter=@repo/web build`
- Unit tests: `bun run test:unit`
- [UI regressions](./docs/testing/playwright-integration-strategy.md#general-ui-regressions) against the seeded stack with `bun run test:ui`
- Full test harness (unit + containerized integration + Playwright): `bun run test:all`
- Browser smoke tests against a prepared stack: `bun run test:e2e:smoke`
- Visual regression tests against a prepared stack: `bun run test:visual`
- Update reviewed visual baselines: `bun run test:e2e:update`
- Docker test stack up (build + detached): `bun run docker:test:up`
- Docker test stack status: `bun run docker:test:ps`
- Docker test stack logs (follow): `bun run docker:test:logs`
- Docker test stack down: `bun run docker:test:down`
- Docker test stack reset (remove volumes): `bun run docker:test:reset`

See [Browser and Integration Test Harness](./docs/testing/playwright-integration-strategy.md)
for coverage, determinism rules, product-intent triage, and planned increments.

### Image Deep Zoom worker

Web accepts image uploads. A separate worker consumes image tile jobs from MongoDB.
In [shared storage mode](./docs/SHARED_STORAGE.md) the worker publishes WebP tiles to a private S3 bucket
and Vizzy serves them directly. In filesystem mode the gateway reads the worker’s MBTiles archives directly.
Ordinary image/video jobs continue to run in Web.

For manual filesystem development, configure `apps/web/.env` with
`IMAGE_DEEP_ZOOM_UPLOADS_ENABLED=true` and a stable `IMAGE_DEEP_ZOOM_NODE_ID`. Start these in separate terminals:

```sh
bun run dev:studio
bun run image-worker:dev
```

The worker requires Node 26+ and reads `apps/web/.env`. Restart its command after changing
worker code. It rebuilds the bundle before starting.

The Dockerfile builds Web with target `production` and the worker with target `image-worker`.
In filesystem mode Web and worker need
the same database, data mount and stable `IMAGE_DEEP_ZOOM_NODE_ID`. Keep `image-tiles/`, `previews/`
and `image-tile-work/` on one filesystem for hard-link publication.

### Container Source Maps (Debug Builds)

- Local debug image with source maps embedded:
  `BUILD_SOURCEMAPS=true KEEP_SOURCE_MAPS=true bun run docker:build`
- Local production-like image without source maps:
  `BUILD_SOURCEMAPS=false KEEP_SOURCE_MAPS=false bun run docker:build`
- CI workflow `Container Image (OCI)` supports a manual `workflow_dispatch` toggle (`include_sourcemaps`) to keep `.map` files in published images.

## Main application entry points

- `/gallery` project listing
- `/quarry` project management
- `/quarry/editor` editor flow
- `/wall` wall node endpoint (query params `c`, `r`, `w`)

## Operational Invariants

- Scope identity is `(projectId, commitId, slideId)` and must remain stable
- Bus cleanup must not delete active scopes (editors/walls present)
- Video sync timestamps are authoritative server-side once playback starts
- Autosave only updates mutable HEAD context

## Third-Party Notices

- Build-time plugin: `apps/web/plugins/thirdPartyNotices.ts`
- Generated artifacts:
    - `/third-party-notices.json`
    - `/THIRD_PARTY_NOTICES.txt`
- In-app page: `/legal/notices`

The notices are generated from tree-shaken modules detected in production bundle chunks.

## Text Rendering Model

- Text styling is authored in Lexical HTML and rendered through both:
    - editor DOM,
    - canvas via SVG `foreignObject`,
    - wall DOM renderer.
- Baseline text context (font family, base font size, line-height, padding) is centralized in `apps/web/src/lib/textRenderConfig.ts` and reused by all renderers to avoid drift.
- Font size in toolbar is displayed as virtual `px` for UX, but stored as `em` in inline styles for scale-safe persistence.
- Canonical text scale for font-size conversion uses `scaleY` by design. Alternative considered: isotropic average `sqrt(scaleX * scaleY)`.

## Known Technical Debt (Current)

- High complexity hotspots:
    - `EditorSlate`
    - `Toolbar`
    - upload route `onUploadFinish`
    - upload route `detectMediaType`

### Known issues

- While a controller is bound to a wall under active editor live broadcast, controller slide state can drift from scope reality; `slides_updated` metadata events are now partially reconciled client-side, but structural slide changes still require full commit refetch and can momentarily desync.
- Gallery takeover confirmation modal currently uses a custom layering treatment instead of the shared app dialog stack; this was introduced to work around dialog z-index conflicts with project cards and should be replaced by a unified, application-level dialog layering fix.
- Upload tokens and incomplete transfers are host-local. Keep resumable uploads on their originating gateway. Portal grants use MongoDB and follow the active wall binding.

### Things to look at in the future

- Upload dialog (`apps/web/src/components/UploadDialog.tsx`): progress tracking is keyed by filename, so same-name files can collide in UI status updates.
- Upload flow token lifecycle: upload tokens are short-lived (15 minutes), and finalize validation occurs server-side; long uploads may fail at finalize if token expiry is hit mid-transfer. Consider a refresh/reissue strategy or finalize-window policy.

## Security Considerations

See [playback timing and animation](./docs/PLAYBACK_TIMING.md) for clock ownership, video drift, late joins and the [source and presentation history model](./docs/WORKSPACE_STAGING.md#source-and-presentation-history).

Review [workspace permissions and Portal grants](./docs/WORKSPACE_STAGING.md#routing-permissions-and-audit) when changing controller routes. Each release makes its linked assets readable to all browser entries in that release. Review bindings before publication. See [workspace media](./docs/WORKSPACE_MEDIA.md) for the scope of library links.

### Access Control Audit Note (Public/Published vs Membership)

- Do not conflate `membership access` (`canViewProject`: owner/collaborator/admin) with `public/published access` (limited read access for logged-in users when content is public and published).
- Any endpoint using `canViewProject` should be reviewed when used by gallery/public preview flows, to confirm whether strict membership is intended or a scoped public/published exception is required.
- Re-audit these endpoints when changing auth rules:

1. `apps/web/src/server/projects.fns.ts`: `$getProject`, `$getCommit`, `$listAssets`, `$listAssetsByUrlsForPicker`, `$getProjectCommits`, `$getAudits`, `$getAuditsPage`.
2. `apps/web/src/server/bus/bus.peers.ts`: websocket editor session checks in `registerEditorPeer` and `recomputePeerAuthContexts`.
3. `apps/web/src/routes/api/assets/$uri.ts`: public/published fallback logic must stay aligned with gallery preview requirements and not regress to strict membership-only checks.

### CSP rationale (apps/web/src/start.ts)

- CSP is set server-side in middleware and uses a per-request nonce for script execution.
- Development uses `Content-Security-Policy-Report-Only` so violations are visible without breaking local workflow.
- Production enforces CSP and keeps `script-src` strict (dev-only `unsafe-eval` support exists for tooling/HMR behavior).
- Styles are split intentionally:
- `style-src` / `style-src-elem` stay nonce-based in production for `<style>` blocks.
- `style-src-attr 'unsafe-inline'` is enabled because the app currently relies on many React inline style attributes (`style={{ ... }}`) for runtime positioning/rendering.
- Reporting is wired to `/api/report-csp` on the same origin, and both legacy (`report-uri` / `Report-To`) and modern (`Reporting-Endpoints`) signals are emitted to improve browser coverage.
- Current resource directives (`connect-src`, `frame-src`, `img-src`, `media-src`, `font-src`, `worker-src`) are intentionally broader than minimum to support websocket transport, iframe web layers, map resources, and media pipelines; tighten these host lists over time using collected CSP reports.

## Development considerations

### Safe Order for Refactors

1. Pure performance internals with no API changes
2. Dead code removal guarded by lint/tests
3. Component decomposition and behavior-preserving rewrites
4. Optional protocol/index optimizations

### Do-Not-Break Checklist

- Wall hydration on bind/unbind
- Active video sync consistency
- Autosave and manual save semantics
- Asset creation + editor broadcast
- Commit history and branch promotion flows

### Suggested Validation After any Changes

- Lint + type checks
- Upload image/video and verify asset records
- Multi-editor sync test on same scope
- Wall bind/unbind + hydrate verification
- Manual save + publish/unpublish regression pass

## License

[MIT](./LICENSE)
