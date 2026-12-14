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

Open [Studio](http://localhost:3670) after Vite starts. On the first visit Vite may optimize dependencies and reload the page. Wait for that reload to finish before requesting your setup code. The first run downloads container images. [Compose](../compose.dev.yaml) manages the three supporting services. Vite and the standalone image worker run from your checkout with live source access. The web process starts the regular media worker, cluster gateway and workspace scheduler. This development profile uses one MongoDB member and one SeaweedFS Mini process. It cannot establish failover or replication performance.

| Service   | Local address          | Purpose                                              |
| --------- | ---------------------- | ---------------------------------------------------- |
| Studio    | http://localhost:3670  | Editor, Gallery, API, Git, versioned SDK package     |
| MongoDB   | 127.0.0.1:37018        | Development database `vizzy_dev`, replica set `rs0`  |
| SeaweedFS | http://127.0.0.1:38333 | Private S3 bucket `vizzy-dev`, including image tiles |
| Mailpit   | http://127.0.0.1:38025 | Development inbox                                    |
| SMTP      | 127.0.0.1:31025        | Local mail capture                                   |

The [setup script](../tooling/development/setup.ts) creates ignored local credentials under `.vizzy-dev/`, waits for a writable replica set, verifies a signed S3 write and read, and provisions the encrypted `storage.s3` record through the same resolver as the deployment agent. It writes matching resolved settings for web and worker to `apps/web/.env`. Keep both local files private. Preserve them alongside the volumes. The script refuses to replace an unrelated environment file. If you already have a configured checkout, keep it and use a second worktree or follow [Manual setup](#manual-setup).

### First administrator

1. Open [bootstrap](http://localhost:3670/bootstrap) and request the setup code. Copy the code from the Studio server terminal into the wizard.
2. Use a development address such as `admin@example.test`. Set the SMTP host to `127.0.0.1`, port to `31025`, and sender to `vizzy@example.test`. Mailpit accepts any non-empty development username and password. Use `local` for each. Leave Secure and Require TLS off and select Ignore TLS for the loopback capture service.
3. Open the [local inbox](http://127.0.0.1:38025), enter the verification code and finish onboarding. Use the inbox for subsequent login emails too. Nothing needs to reach a real mail provider.

### Stop and restart

Stop the terminal processes with Ctrl+C. Run `bun run dev:stop` to stop the containers while preserving volumes. Run `bun run dev:local` to resume. Avoid deleting volumes or regenerating keys independently.

For separate logs run `bun run dev:setup` once, then run `bun run dev:studio` and `bun run image-worker:dev` in separate terminals. Restart the worker after changing worker code or settings. The shared bucket serves deep-zoom images directly through Vizzy. Geographic maps still need a configured Martin endpoint.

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

Copy [the sample](../apps/web/.env.sample) to `apps/web/.env` only in an unconfigured checkout. Supply your own replica-set URL, independent random auth and configuration secrets, origin and local data directory. Without shared storage use local files and keep deep zoom disabled until you have configured the [image worker and Martin](../README.md#image-deep-zoom-worker). For shared installations follow [shared storage](SHARED_STORAGE.md). Start with `bun run dev:studio`.

## Validation

Run `bun run test:unit` and `bun run lint`. Install Chromium with `bunx playwright install chromium` before browser tests. Run `bun --no-env-file apps/web/tools/sdk-playground.ts` to test a fresh SDK installation. For full acceptance see [integration status](INTEGRATION_STATUS.md) and [workspace checks](WORKSPACE_STAGING.md#repeatable-checks). The [test stack](../docker-compose.test.yml) has separate disposable databases and fixtures. Never target the development installation with a test seeder.
