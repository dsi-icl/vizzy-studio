# Developing Vizzy

Choose the workflow that matches what you are changing.

- **Presentation authors** need Git, Bun 1.4.5 and Node 26. With an existing Vizzy installation, use [Create and preview a project](#create-and-preview-a-project). You can also try the [SDK example](../packages/sdk/README.md#without-vite) from this repository without running Vizzy.
- **Vizzy contributors** can start the application and its dependencies with the instructions below. Use a dedicated checkout and a local Docker engine with Compose v2 or later.
- **Release and backend developers** can use Docker guests on Windows, macOS and Linux or [Linux execution](#linux-execution). The browser playground simulates backend code on Windows, macOS and Linux.

## Start a local installation

Run from the repository root. Install Git, Bun 1.4.5, Node.js 26 and Docker with Compose. Use a local engine on a trusted development machine. Install FFmpeg and ffprobe for video processing. You can exercise ordinary project creation and the SDK without them. Image text recognition needs no system package: the media worker runs the bundled Tesseract WebAssembly engine and English model from `bun install`.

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
| viewer@example.test       | User, viewer of the examples          |

Choose **Launch wall** on Dual display. Open **Wall gallery**, wait for the 2 × 1 layout, choose **Dual panorama**, then **Load project**. The two independent screens and the controller share the same wall. Laboratory has four screens. Data Observatory launches eight screens at a time, with column selection. The seed inserts zero device keys. Launching Laboratory through /dev registers four screen identities and one controller. Wall gallery adds a sixth identity. The managed Vite plugin accepts same-origin requests to /dev/device on loopback for seeded walls only. The browser generates P-256 keys and keeps them in local storage by role, wall, display and position. The plugin registers only the public key. Reopening the same simulator reuses its identity. Revoked or reassigned devices stay blocked. Ordinary connections to localhost receive no automatic approval. Keep this trusted, loopback-only setup separate from production. Clearing browser storage creates new identities. The dashboard is a Vite serve plugin, excluded from production builds.

Eight published examples have separate editable drafts. They include a media folder with an image and video, a two-location atlas and layout-specific calibration stages. The atlas needs a vector basemap. Empty Project, Wall Coordinates, Programmable Dashboard and Background Tasks start as drafts. The latter three have Git-backed source in Code. Use **Code** next to **Insert element** in the visual editor. The link opens the same branch in a new tab. Schedule Summary in Studio to exercise the task. The local SDK can simulate these without the production runner.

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

The [development catalog](../tooling/development/catalog.ts) defines twelve projects and five wall layouts. The [seed](../tooling/development/seed.ts) skips existing projects. Run `bun run dev:seed` to add missing examples while preserving edits, device assignments and current wall bindings.

#### Screen Sync Lab

Open [Laboratory](http://localhost:3670/dev?wall=dev-lab), choose **Wall gallery**, select **Screen Sync Lab** and **Load project**. The 3840 × 2160 stage spans four 1920 × 1080 screens. Look for steps in moving diagonals at the vertical and horizontal joins. Change slides with the controller.

| Slides                     | What to check                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sweep GIF and APNG         | The same 32 frames loop every 1.6 seconds. Check the diagonals across the centre on both formats.                                                 |
| Wave WebM                  | Check the moving wave across the joins and after pausing and resuming.                                                                            |
| SVG, PNG and Deep Zoom     | Inspect the rings and diagonal lines. The PNG has 320, 640 and 1280 pixel variants. The JPEG has a preview and 17 WebP tiles across three levels. |
| SDK moving trace           | A programmable web layer draws a moving chart using the SDK server clock.                                                                         |
| Persistent bands           | Advance from teal to amber. The same programmable background changes colour on the slide cue.                                                     |
| Motion                     | Repeating text and shape keyframes over solid, waves, particle and i-pattern backgrounds.                                                         |
| Diagonal alignment and map | Check line continuity and map framing across the centre. Map detail depends on the configured tile source.                                        |

The Calibration folder includes a WOFF2 font from the existing Inter package. The seed generates the images and derived files locally, reuses the checked-in video, and writes ready media directly to the configured development object store. This exercises delivery and rendering. Test upload progress and worker recovery separately. Browser simulation cannot establish physical display sync.

The lab has a Git workspace and a pinned release built from bundled fixture sources. Its Counter service example is inactive. Programmable Dashboard and Background Tasks are private source examples covering the project screen, controller, backend, function and task. The seed grants no external feeds and starts no schedules. Optional application imports remain separate.

Run `bun run test:dev --media` with Playwright Chromium installed to check GIF and APNG timing and render both SDK programs. Four Chromium processes sample the panel joins against an unsplit reference for the moving background, GIF, APNG and WebM. The background check includes a loop boundary and a deliberately delayed panel. The mean absolute channel difference must be below 2 for aligned frames and above 3 for the delayed case, on a 0–255 scale. These checks use controlled timestamps and video seeks. They measure rendering continuity, not real-time playback jitter.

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

Change `elements/Welcome.tsx`, commit and push. In Studio place the element on a slide, review the linked source branch and publish through Stages. Git pushes leave current playback unchanged. Use [Linked media](WORKSPACE_MEDIA.md) for library uploads and [mixed slides](MIXED_SLIDES.md) for custom slides and persistent backgrounds.

## Local programmable previews

The managed loopback development server runs Studio and the media worker on your host. Docker runs the data services and isolated Linux guests for compilation, functions and backends. Use Docker Desktop in Linux container mode on Windows or macOS, or Docker Engine on Linux. Run `bun run dev:setup` to fetch the guest image after upgrading an existing checkout. This preserves projects and settings. Start with `bun run dev:local`. The host account needs Docker CLI access. Do not expose the development server or mount the Docker socket into a guest.

**Admin → Overview** checks the compiler on the responding gateway. A failed check affects new programmable builds. Check Docker, the guest image and available capacity before retrying. A configured supervisor takes precedence. Production does not use the development Docker launcher.

Each program (a project, its preview, the compiler, gateway calls or the availability check) is limited to a few pending guest starts until one of its starts reports ready. After that it starts guests concurrently, within the usual pool and slot limits. The availability check always starts one guest at a time. A start that Docker refuses, or that is not ready by its deadline, puts the program into probing: one start at a time, after a retry delay that doubles per consecutive failure up to a ceiling. Other requests get a prompt 503 with the reason. A guest that answers but breaks the runner protocol is reported to the caller as a guest error and does not count as an engine failure. After a bounded number of consecutive engine failures the program stops creating containers, and the server logs a `[Workspace]` warning. **Admin → Capacity**, the Operations attention list and the project's **Run** page show the reason. Every guest carries a label naming this checkout's development gateway. The gateway lists its labelled containers with `docker ps` under a deadline at a growing interval, and runs `docker rm -f` on each one this process is not using: starts that never answered, failed removals and guests of an earlier boot. Containers without that label are never touched. A container whose start failed may still be in creation inside the engine, so it counts as present until it is removed or a listing taken `createSettleMs` after the failure omits it. Only a sweep that leaves none of these behind, with no unconfirmed start pending, allows a single probe start for the stopped programs, and only once the probe delay has passed. That delay doubles per failed probe up to a ceiling of minutes, so an answering engine that cannot start guests gets probes at a growing interval rather than one per check. Admin → Capacity, the Operations attention list and the project's Run page then say that the container engine answers but cannot start guests, and the server logs that once. An answering `docker ps` alone never resumes a program. A program resumes, with another warning, only when a start reaches ready; that also resets the probe delay. Every other stopped program then gets one probe start of its own. A development server reload evaluates the launcher again in the same process while earlier copies keep running, so all copies share one engine state. The deadlines, delays and limits are `engineBounds` in [the launcher](../apps/web/src/server/workspace/isolate.ts). The Bubblewrap and supervisor launchers leave nothing behind after a failed start and keep their own concurrency, so these limits apply only to the development Docker launcher.

#### Recorded bug: guests piling up while the engine hung (18 Dec 2026)

- **What happened.** The Podman VM behind the local Docker CLI hung from about 21:20 to 21:58 UTC. The development servers kept launching a new `docker run --rm` for every request. Each attempt left a `vizzy-dev-guest-<uuid>` container in the Created state that never started, while its Docker CLI hung until the ready deadline killed it. 170-odd such containers were created between 21:20:44 and 21:58:13 UTC and removed by hand after the VM restarted.
- **Evidence.** The launcher had no logging, so the development server log contains no runner, guest or container lines for the hang. It shows the shared services failing at the same time. There are 261 `MongoNetworkTimeoutError: connection <monitor> to 127.0.0.1:37018 timed out` causes from about 21:31 to 21:47. `MongoDB connectivity check failed: Server selection timed out after 5000 ms` appears from about 21:32 to 21:33. There are also 21 `[Workspace] Retaining last execution limits` warnings from about 21:45 to 21:47. That warning comes from the same runtime check cycle that calls the availability probe, which launched a guest container every few seconds, each waiting out its ready deadline, while the gateway was ineligible. These times are approximate: server lines carry no timestamp, so each is dated by the nearest earlier Vite line. That the probe created most of the containers is an inference from the cadence, about one every 13 seconds across the running servers.
- **Cause.** The launcher never backed off. Neither a deadline nor a non-zero exit stopped the next request from creating another container. Nothing removed a container that had been created but never started.
- **Fix.** The probing limit, backoff, stop with a reason, health check and cleanup described above. These are covered by `apps/web/tests/unit/workspaceEngine.test.ts`. Its fake engine controls `run`, `version` and `rm` separately. It includes the incident case, where `version` answers but guests never start. Over a 40-minute window of fake time, the earlier runner created 400 containers for two programs. The current one creates one probe per check interval and removes each container before the next probe.

#### Recorded bug: guests leaking while the engine answered but could not start them (19 Dec 2026)

- **What happened.** The Podman VM stalled. The development server on port 3670 left guest containers in the Created or Initialized state, about 50 at peak, created in bursts such as 8 within 50 seconds.
- **Evidence.** The server log repeats `Stopped creating guests for availability` 199 times and `Container engine answers; resuming availability` 172 times, in runs of up to 33 identical lines with nothing between them. One breaker logs each of these at most once per stop, so at least 33 copies of the launcher ran at once. The log shows 36 distinct `(ssr) page reload` times before the longest run: each reload evaluated the server entry again, which started another workspace runtime with its own copy of the launcher, while the earlier ones kept running. Every copy had its own breakers, its own single-flight availability probe and its own in-memory list of containers to remove, which a restart also lost.
- **Cause.** Engine state was per module copy, so the bounds multiplied with every reload. A passing `docker version` check re-armed a probe after every cleanup, so each copy could leak one guest per check interval while the engine answered but could not start guests. Cleanup removed only names this copy remembered, and treated "no such container" from `rm -f` as removed even for a container whose creation was still in flight.
- **Fix.** One workspace runtime per process: a reload stops the earlier runtime, which releases its leases, before the new one starts its loops, through the same process slot that replaces the gateway cluster (`apps/web/src/server/processSlot.ts`, covered by `apps/web/tests/unit/workspaceRuntimeReload.test.ts`). The media worker and the signage planner are held the same way: the earlier worker settles its claimed jobs and the earlier planner hands back its leases before the reloaded one starts (`mediaWorkerReload.test.ts`, `signageRunnerReload.test.ts`). Shared engine state per process, the label sweep, the settle rule for failed creations and the probe delay described above. `apps/web/tests/unit/workspaceEngine.test.ts` covers an in-flight creation that appears later, an hour of an engine that answers but cannot start guests (one probe per check before, 62 containers; with growing probe delays, 17), sweeping an earlier boot's guests without touching others, and a reloaded copy of the launcher sharing the state.

### Draw across a wall

Open **Wall Coordinates** in Studio, choose **Code** and open [project/screen.tsx](../tooling/development/coordinates/project/screen.tsx). Use the screen selector to inspect each quadrant. Studio labels screens starting at 1. The SDK starts at 0 in the top left. Column 2, Row 2 therefore reports `col = 1`, `row = 1` and pixel origin (1920, 1080).

Launch **Laboratory** from [the local dashboard](http://localhost:3670/dev?wall=dev-lab) and bind the project with **Launch live preview** to see the rings meet across the four screens. Each client renders only its 1920 by 1080 portion of a 3840 by 2160 canvas. The [SDK projection guide](../packages/sdk/README.md#wall-projection) explains the calculation.

To try this outside Studio, use **Develop locally** to clone Wall Coordinates. In the cloned folder run `bun install` and `bun run dev`. Choose the 2 by 2 grid in the playground, or open `/wall?w=lab&columns=2&rows=2&c=1&r=1` on the Vite server for just the bottom-right screen.

### Test the controller and backend

To exercise **Programmable Dashboard**, launch **Dual display** and open **Wall gallery**. In the visual editor choose **Launch live preview → Dual display**. The Gallery and controller show the project controller when the draft is ready. Studio retains slide navigation. Live binding starts an isolated backend with empty recorded inputs when the project has a server entry. Vote works without a Code tab. To try Vote in Code without a wall, choose **Test server code → Start server test**. Keep the default **Test without external data**. Expand **Use sample data (optional)** only if you need to simulate a feed. The wall and editor show the project application behind editable layers. An explicit programmed slide takes precedence. Preview state is separate from published state.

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

The command merges into the normal configuration collection and grants only the named development project access. It refuses conflicting definitions, revoked grants and more than four total inputs. An identical rerun leaves grants unchanged. Project import and feed setup are separate transactions. A feed conflict leaves the imported private draft intact. Review or revoke grants in Runtime → Tasks and feeds. Import does not publish the project or launch a wall.
