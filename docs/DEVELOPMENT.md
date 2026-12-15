# Developing Vizzy

Choose the workflow that matches what you are changing.

- **Presentation authors** need Git, Bun 1.4.4 and Node 26. With an existing Vizzy installation, use [Create and preview a project](#create-and-preview-a-project). You can also try the [SDK example](../packages/sdk/README.md#without-vite) from this repository without running Vizzy.
- **Vizzy contributors** can start the application and its dependencies with the instructions below. Use a dedicated checkout and a local Docker engine with Compose v2 or later.
- **Release and backend developers** also need [Linux execution](#linux-execution). The browser playground simulates backend code on Windows, macOS and Linux.

## Start a local installation

Run from the repository root. Install Git, Bun 1.4.4, Node.js 26 and Docker with Compose. Use a local engine on a trusted development machine. Install FFmpeg and ffprobe for video processing and Tesseract for OCR. You can exercise ordinary project creation and the SDK without those media tools.

```sh
bun install --frozen-lockfile
bun run dev:local
```

Open the [development dashboard](http://localhost:3670/dev) after Vite starts. Wait for Vite to finish optimising dependencies on the first visit. The first run downloads container images. [Compose](../compose.dev.yaml) manages the three supporting services. Vite and the standalone image worker run from your checkout with live source access. The web process starts the regular media worker, cluster gateway and workspace scheduler. This development profile uses one MongoDB member and one SeaweedFS Mini process. It cannot establish failover or replication performance.

| Service   | Local address          | Purpose                                              |
| --------- | ---------------------- | ---------------------------------------------------- |
| Studio    | http://localhost:3670  | Editor, Gallery, API, Git, versioned SDK package     |
| MongoDB   | 127.0.0.1:37018        | Development database `vizzy_dev`, replica set `rs0`  |
| SeaweedFS | http://127.0.0.1:38333 | Private S3 bucket `vizzy-dev`, including image tiles |
| Mailpit   | http://127.0.0.1:38025 | Development inbox                                    |
| SMTP      | 127.0.0.1:31025        | Local mail capture                                   |

The [setup script](../tooling/development/setup.ts) creates ignored local credentials under `.vizzy-dev/`, waits for a writable replica set, verifies a signed S3 write and read, and provisions the encrypted `storage.s3` record through the same resolver as the deployment agent. It writes matching resolved settings for web and worker to `apps/web/.env`. Keep both local files private. Preserve them alongside the volumes. The script refuses to replace an unrelated environment file. If you already have a configured checkout, keep it and use a second worktree or follow [Manual setup](#manual-setup).

### Seeded development sandbox

On a new Compose installation, `dev:local` configures local mail, creates the first administrator, and inserts missing examples before starting Studio and the worker. Visit [/dev](http://localhost:3670/dev), choose an email and request a code. Read it in [Mailpit](http://localhost:38025). There is no shared password. Existing installations keep their original administrator and SMTP configuration. Sign out before switching users.

| Identity                  | Example access                        |
| ------------------------- | ------------------------------------- |
| admin@example.test        | Administrator on a fresh installation |
| editor@example.test       | Owner of the examples                 |
| collaborator@example.test | Editor                                |
| viewer@example.test       | Viewer                                |

Choose **Launch wall** on Dual display. Open **Wall gallery**, wait for the 2 × 1 layout, choose **Dual panorama**, then **Load project**. The two independent screens and the controller share the same wall. Laboratory has four screens. Data Observatory launches eight screens at a time, with column selection. Each screen uses a browser-generated identity. The development middleware registers the public key against the selected example wall on first launch. Keep this trusted, loopback-only setup separate from production. Clearing browser storage creates new identities. The dashboard is a Vite serve plugin, excluded from production builds.

Seven published examples have separate editable drafts. They include a media folder with an image and video, a two-location atlas and layout-specific calibration stages. The atlas needs a vector basemap. Empty Project, Programmable Dashboard and Background Tasks start as drafts. The latter two have Git-backed source in Code. Review and publish them with a Linux execution runner. Schedule Summary in Studio to exercise the task. The local SDK can simulate these without the production runner.

| Command                         | Behaviour                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run dev:seed`              | Add missing records to the running local stack, preserving existing accounts, settings, edits, bindings and source                    |
| `bun run dev:status`            | Report the Compose stack, document counts and database and object store readiness                                                     |
| `bun run dev:stop`              | Stop the active Compose project and retain volumes                                                                                    |
| `bun run dev:reset`             | Switch to fresh Compose volumes and start with examples                                                                               |
| `bun run dev:clean`             | Switch to fresh volumes and start the ordinary onboarding flow without examples                                                       |
| `bun run dev:restore vizzy-dev` | Select the initial volumes again. Then run `bun run dev:local`                                                                        |
| `bun run test:dev`              | Exercise a random temporary database and in-memory object store, then remove only that test database                                  |
| `bun run test:dev:browser`      | With Studio running and Dual display idle, launch the example via Gallery and check both peers and controller. Leaves the demo bound. |

Stop Studio and the worker before switching stacks. Each switch prints the previous stack name. Save it to restore that stack. The selection lives in `.vizzy-dev/stack`. Stacks share local service credentials but have independent database and SeaweedFS volumes. Mailpit messages are ephemeral. Use the stack name with `docker compose -p NAME -f compose.dev.yaml ps` when inspecting an alternate stack.

### What the default examples cover

The [development catalog](../tooling/development/catalog.ts) defines ten projects and five wall layouts. The [seed](../tooling/development/seed.ts) skips projects that already exist, so rerunning it preserves local edits.

| Area                                        | Included on a fresh seed                                                                                             | Outside the default seed                                                                                                   |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Editor layers                               | Background, shape, line, text, map, image and video                                                                  | Web embeds and the schema's graph variant                                                                                  |
| Media Showcase                              | A PNG and a WebM in the Waves folder                                                                                 | Image size variants, Deep Zoom pyramids and animated image fixtures                                                        |
| Programmable Dashboard and Background Tasks | Private Git workspaces with screen, controller, backend and function code. Background Tasks also has a Summary task. | Published builds, a running schedule, persistent services, external feed grants and programmable slide or element examples |
| Wall layouts                                | Desktop, dual, laboratory, observatory and portrait signage                                                          | Pre-bound presentations or connected physical screens                                                                      |

**Deep Zoom** is an optional mode of the image layer. Interactive Atlas uses map tiles, which exercise a different path. Media Showcase inserts its files directly into object storage and creates library records without submitting an image processing job. The [SeaweedFS smoke test](../apps/web/tools/seaweed-smoke.ts) includes a separate tiled image fixture. Running it does not install an example project in Studio.

**Optional Git imports.** From this checkout run `bun run dev:import bitcoin`, `bun run dev:import starter` or `bun run dev:import microlod`. These read sibling repositories do-bitcoin-vizzy at feat/programmatic-vizzy, do-micrlod-playground at main, and do-starter-vizzy at feat/vizzy-port. They send the committed Git pack through the workspace receive-pack implementation. The first import creates a private project. Existing projects are skipped. Subsequent changes use the Git URL in Code. No remote is modified. External media, feed approvals and runtime settings remain separate. MicroLOD needs its two library bindings. Use `bun run test:dev --imports` when all three checkouts are present.

### First administrator

For manual onboarding use `bun run dev:clean`. If setup was interrupted, use `bun run dev:setup` then `bun run dev:studio` to finish before seeding.

1. Open [bootstrap](http://localhost:3670/bootstrap) and request the setup code. Copy the code from the Studio server terminal into the wizard.
2. Use a development address such as `admin@example.test`. Set the SMTP host to `127.0.0.1`, port to `31025`, and sender to `vizzy@example.test`. Mailpit accepts any non-empty development username and password. Use `local` for each. Leave Secure and Require TLS off and select Ignore TLS for the loopback capture service.
3. Open the [local inbox](http://127.0.0.1:38025), enter the verification code and finish onboarding. Use the inbox for subsequent login emails too. Nothing needs to reach a real mail provider.

### Stop and restart

Stop the terminal processes with Ctrl+C. Run `bun run dev:stop` to stop the containers while preserving volumes. Run `bun run dev:local` to resume. Avoid deleting volumes or regenerating keys independently.

For separate logs run `bun run dev:setup` once, then run `bun run dev:studio` and `bun run image-worker:dev` in separate terminals. Restart the worker after changing worker code or settings. The shared bucket serves deep-zoom images directly through Vizzy. For geographic maps set MAP_TILE_ARCHIVE to the absolute path of a trusted MVT MBTiles archive on each gateway. Plain and gzip-compressed tiles are supported. Alternatively set MAP_TILE_BASE_URL to an XYZ service serving /protomaps/{z}/{x}/{y}. The archive takes precedence.

### Troubleshooting

- Run `docker compose -f compose.dev.yaml ps` and `docker compose -f compose.dev.yaml logs --tail 80` to inspect startup. If `docker version` hangs or reports only the client, start or repair the local engine first.
- `bun run dev:setup --prepare` creates the local credentials for manual Compose startup. `bun run dev:setup --check` performs database and storage checks and initializes the development configuration against the running services. Both commands use the fixed local endpoints above.
- If MongoDB advertises `mongo:27017` inside Compose, keep `directConnection=true` in the host URL. The single member is reachable from the host through its published port.
- If the image worker cannot see a completed upload, check that web and worker started with the same environment. In Studio open the project's Code tab and inspect the runtime report. A pending upload must finish processing and indexing before a linked preview or release can be built.
- An SDK package download failure usually means that the originating Vizzy host is unavailable. Check the URL in the cloned project's `package.json` and restart Studio if necessary.

## Create and preview a project

1. Create a project in Studio and open **Clone repository**. Generate a Git password and copy the displayed clone command. Use your account email and the generated password at the Git prompt. Keep passwords out of remote URLs.
2. Run the command in a separate directory. An untouched project gets its initial commit on the first fetch. To import existing code, push before the first clone or fetch.
3. In the cloned project run the following commands.

```sh
bun install
bun run dev
```

Open the URL printed by Vite. Expect the Welcome element with your project name and organisation. Try the wall grid, then open `/wall` separately. Add a controller to exercise `/controller`. The [SDK guide](../packages/sdk/README.md) covers file conventions, simulation and controller selection. The generated workspace uses the SDK tarball served by Studio. Vite comes from the package registry.

Change `elements/Welcome.tsx`, commit and push. In Studio place the element on a slide, review the linked source branch and publish through Stages. Git pushes leave current playback unchanged. Use [Code assets](WORKSPACE_MEDIA.md) for library uploads and [mixed slides](MIXED_SLIDES.md) for custom slides and persistent backgrounds.

## Linux execution

Use the [native Bubblewrap instructions](WORKSPACE_STAGING.md#alternative-native-bubblewrap-runner) on a non-root Linux account with a systemd user manager, or the [packaged supervisor](DEBIAN.md) for deployment rehearsal. An installation with no working isolated runner can still serve source and local development, but cannot compile and publish programmable releases. Do not mount a host container socket in a browser-facing service.

For a production-style local server with the native runner, stop Vite, keep the dependencies running, then run from the repository root on Linux:

```sh
bun run --filter=@repo/web build
cd apps/web
HOST=127.0.0.1 PORT=3670 bun --env-file=.env .output/server/index.mjs
```

## Manual setup

Copy [the sample](../apps/web/.env.sample) to `apps/web/.env` only in an unconfigured checkout. Supply your own replica-set URL, independent random auth and configuration secrets, origin and local data directory. Without shared storage use local files and keep deep zoom disabled until you have configured the [image worker](../README.md#image-deep-zoom-worker). For shared installations follow [shared storage](SHARED_STORAGE.md). Start with `bun run dev:studio`.

## Validation

Run `bun run test:unit` and `bun run lint`. Install Chromium with `bunx playwright install chromium` before browser tests. Run `bun --no-env-file apps/web/tools/sdk-playground.ts` to test a fresh SDK installation. For full acceptance see [integration status](INTEGRATION_STATUS.md) and [workspace checks](WORKSPACE_STAGING.md#repeatable-checks). The [test stack](../docker-compose.test.yml) has separate disposable databases and fixtures. Never target the development installation with a test seeder.

## Live inputs for local imports

For the managed development database only, pass an explicit array of approved public WSS bindings over stdin with **bun run dev:import bitcoin --inputs**. The Bitcoin README contains the transaction and relay array. In PowerShell copy only that JSON array to the clipboard and run **Get-Clipboard -Raw | bun run dev:import bitcoin --inputs**. No input is enabled by a normal import. Never paste API keys into the catalogue. Only enable sources you trust the gateway to reach.

The command merges into the normal configuration collection and grants only the named development project access. It refuses conflicting definitions, revoked grants and more than four total inputs. An identical rerun leaves grants unchanged. Project import and feed setup are separate transactions. A feed conflict leaves the imported private draft intact. Review or revoke grants in Tasks and feeds. Import does not publish the project or launch a wall.
