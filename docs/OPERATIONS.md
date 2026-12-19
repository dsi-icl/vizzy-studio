# Install, upgrade or recover Vizzy

Choose the procedure that matches your installation.

| Starting point                                           | Go to                                                                         |
| -------------------------------------------------------- | ----------------------------------------------------------------------------- |
| I want to try Studio on my computer                      | [Local development with Compose](DEVELOPMENT.md)                              |
| I have a new Ubuntu host and a released DEB              | [First installation](#first-installation)                                     |
| I already run Vizzy and am moving to programmable Studio | [First upgrade to programmable Studio](#first-upgrade-to-programmable-studio) |
| I already use the agent and need a compatible update     | [Routine update](#routine-update)                                             |
| An update failed                                         | [Recovery](#recovery)                                                         |
| I maintain release packages                              | [Build and sign releases](DEBIAN.md#release-setup)                            |

**Use [RC5.2](STUDIO_RC.md#rc5-decision-and-candidate-history) for staging.** Earlier RC5 builds have known shutdown or slide-copy issues. Its tag does not publish an APT package. For a staging rehearsal, obtain a reviewed build and matching image digests from your release maintainer. Do not assume that installing the latest public package selects this candidate.

## First installation

### Gather the deployment details

Use Ubuntu 26.04 LTS on amd64 with systemd and cgroup v2. Reserve the `vizzy` service account and its home for the package. Each node runs Studio, an image worker and a supervisor that starts isolated guests on demand. Provision MongoDB and any shared object storage separately.

| Detail          | What to prepare                                                                                                                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host            | Stable private IPv4 address and interface for each node. Use `ip -brief -4 address` to identify the interface.                                                                                     |
| Browser address | One HTTPS origin for users, Gallery and devices. Route HTTP and WebSockets through the load balancers to port 3000. Sticky sessions are unnecessary.                                               |
| Peer network    | Bidirectional TCP 43100 between gateways on a private encrypted network. Each gateway advertises its host address.                                                                                 |
| Database        | MongoDB replica set with a dedicated application database. Use the same database on every node.                                                                                                    |
| Shared values   | The same authentication, configuration encryption and cluster secrets on all nodes. Retain the encryption key securely for recovery.                                                               |
| Media           | For one host, a persistent local volume is supported. For multiple hosts, arrange a shared bucket and a common image worker pool ID. See [SeaweedFS setup](SHARED_STORAGE.md#enable-shared-media). |
| Release         | Verified DEB, package checksum, signing key fingerprint, matching Studio, worker and runtime images, and access to their registry.                                                                 |

### Install the package

Replace the example filename and interface with your own. Compare the checksum and key fingerprint with the values supplied through your trusted release channel. Stop if either differs.

```sh
package=./vizzy_1.2.3_amd64.deb
sha256sum "$package"
dpkg-deb --fsys-tarfile "$package" | tar -xO ./usr/share/keyrings/vizzy.gpg | gpg --show-keys --fingerprint
```

After verification, install the package and choose **one** setup method.

```sh
sudo apt install "$package"
```

**Interactive setup for shared storage** prompts for application settings, worker pool ID and any missing storage settings.

```sh
sudo vizzy setup --interface ens192
```

**File-based setup** works for local or shared storage. Supply a protected file with one literal `KEY=value` per line, without shell quotes. Include `SERVER_DATABASE_URL`, `SERVER_AUTH_SECRET`, `SERVER_CONFIG_ENCRYPTION_KEY`, `VIZZY_CLUSTER_SECRET` and `VITE_BASE_URL`. On a fresh local-only deployment omit all S3 fields. For a shared deployment add the [storage settings](SHARED_STORAGE.md#agent-deployments) and `IMAGE_DEEP_ZOOM_NODE_ID`. The file must be readable by the account performing the shell redirection.

```sh
sudo vizzy setup --interface ens192 --stdin < /secure/vizzy.env
```

Setup starts the services. On a multihomed host choose `--address` with the host IP instead of `--interface`. For the first shared node, run `sudo vizzy storage-import` once if the encrypted storage record does not exist. Other nodes can then use that record. Keep the same worker pool ID across the shared bucket. Keep node identities unique.

### Verify each node

```sh
sudo vizzy status
sudo vizzy doctor
```

Expect Studio, the image worker and supervisor to be active and a fresh guest to respond. If checks fail, leave the node out of rotation. Use `sudo vizzy logs` to inspect service startup. If setup already wrote configuration, correct it and run `sudo vizzy activate` to retry.

On a fresh database, open the public URL at `/bootstrap`. Keep `sudo vizzy logs` open in a second terminal, request the setup code and enter the code from Studio in the wizard. Complete the first administrator account and keep the code out of shared logs and tickets. On an existing installation, an unexpected setup screen is a reason to stop and check the database selection. Under **Operations → Capacity → Gateways and tile delivery**, compare the list with your node inventory. Check [roles and device assignments](PERMISSIONS.md) before allowing users onto the installation.

## First upgrade to programmable Studio

**Changes after RC1.** Inventory users who manage signage and also publish. Give them **Trusted** publishing access where required. Existing staff roles retain both permissions. Check that Gallery covers and media resolve from the published slides. Move any independent public downloads to explicitly public media. Purge previously cached public asset responses from managed caches during cutover. Previously downloaded files and fresh browser caches cannot be recalled. Rolling back to RC1 restores the broader permissions.

Run the [role migration rehearsal](ROLES.md#rehearse-an-upgrade) and verify the expected account count and zero unexplained changes.

**Schedule downtime.** Follow the [migration rehearsal](STUDIO_RC.md#migration-rehearsal) before changing the running installation. This procedure also applies to sites moving from a manually managed service to the agent.

1. Inventory the previous package or service, storage, wall bindings, external demos, active schedules and Git refs. Stop if any application depends on the port-based Serve gateway. Arrange and verify its migration first.
2. Freeze writes and stop all old processes, including workers and schedulers. Preserve the original keys and take matching database and media backups. Verify a restore into empty isolated targets. [Backup coverage and exclusions](SHARED_STORAGE.md#offline-application-archive) explain what to save separately.
3. Follow the [cutover checklist](STUDIO_RC.md#upgrade). Use setup once on new hosts or activation on previously configured hosts. Check one node before adding the rest. An active service can collect external inputs even with no viewers.
4. Complete the [acceptance checks](#before-reopening-traffic) and record the chosen release, sign-off and recovery point.

## Gateway readiness and maintenance

Studio packages Chromium in the image. Browser installation requires internet access during the image build. The outbound connectivity diagnostic defaults to off. To enable it, set `BOOT_NETWORK_CHECK_ENABLED=true` and choose a reachable `BOOT_NETWORK_CHECK_HOST`.

The agent requires HTTP 200 from `/api/ready` on port 3000. It also checks the peer listener, worker and configured supervisor. Remove the gateway from traffic before draining it. Send SIGUSR2 to the running Studio container and confirm readiness changes to HTTP 503. Allow in-flight work to finish before stopping the container. Quadlet allows 60 seconds for container shutdown and 90 seconds for the systemd stop operation. Check for the gateway shutdown completion message.

For incompatible cluster protocols, schedule a maintenance window. Drain and stop all old gateways, wait for their discovery records to expire, then activate the matching set. Confirm readiness and membership before restoring traffic. Apply the same rule during rollback. An incompatible peer keeps readiness at HTTP 503.

## Routine update

Use this path only when the release notes explicitly allow compatible updates. Drain one node at a time. Check the proposed version against the approved release before installing it.

```sh
sudo apt update
apt-cache policy vizzy
sudo apt install --only-upgrade vizzy
sudo vizzy activate
sudo vizzy status
sudo vizzy doctor
```

APT updates the installed package. Activation switches the running services to its pinned images. Verify the node before returning it to rotation and continuing on the next node.

### Release numbers (decision 92)

Release numbers are stored per format and given at publish, in the same transaction as the publish. Releases published before that change have none until the one-off backfill numbers them in the order they were first published (from the audit log, else the version's save time). A release is a version that is published now or has a publish record; a sealed artifact alone does not count. It is a dry run unless `--apply` is supplied, and repeating it changes nothing. Each format is numbered in one transaction with its counter, so a publish or a second backfill running meanwhile never shares a number or leaves a gap.

A format is **refused** and left unchanged when a version still without a number was first published before one that already has a number (for example an old release published again after the upgrade). Numbering it would put releases out of publish order, and renumbering would change release names people already see. The run lists refused formats; decide for each whether to accept the order or renumber it by hand.

```sh
bun build apps/web/tools/number-releases.ts --target=node --outfile=apps/web/.output/number-releases.mjs
SERVER_DATABASE_URL=... node apps/web/.output/number-releases.mjs
SERVER_DATABASE_URL=... node apps/web/.output/number-releases.mjs --apply
```

## Before reopening traffic

- Sign in with an ordinary project account. Open an existing slide, verify its assets and check the expected Studio controls.
- Launch a known release from Gallery. Verify the wall, controller, slide navigation and a representative video or tiled image.
- Confirm a programmed screen and controller use the intended release. Check one scheduled service and its active source. Reconnect through each load balancer.
- Compare the cluster inventory and worker queues with the pre-upgrade record. Confirm that live editors can reconnect. Record exceptions and the operator who accepted them.

## Recovery

| Situation                                                 | Action                                                                                                                                                                                                                |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial setup failed                                      | Keep ingress closed. Check configuration, service logs and image availability. Retry activation after correcting the problem. First setup has no previous managed release.                                            |
| Activation failed, previous data format still compatible  | Inspect status for automatic fallback. If needed run `sudo vizzy rollback`, then verify status and doctor.                                                                                                            |
| Agent version must also change                            | Reinstall the previous verified DEB and activate its matching image references.                                                                                                                                       |
| Data format, media destination or persisted state changed | Stop all writers. Preserve the failed state. Agree how to reconcile subsequent writes and external effects. Restore matching snapshots into empty targets using the [full rollback procedure](STUDIO_RC.md#rollback). |

**Image rollback leaves the database, media and installed agent unchanged.** Never run two copies of the same scheduled feed against independent restored databases.
