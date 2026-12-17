# Deploying Vizzy with APT

For your first installation or an existing site, start with the [operator guide](OPERATIONS.md). The release setup below is for maintainers.

The first package targets amd64 Linux hosts with systemd, cgroup v2 and Podman 4.9 or later. Target Ubuntu 26.04 LTS amd64 for deployment and staging. The release build and CLI packaging tests run on Ubuntu 26.04. The DEB installs a single TypeScript executable compiled with Bun. Administrators use `vizzy` and systemd starts the same binary as `vizzy supervisor`. Hosts need neither Bun nor Python for Vizzy. The DEB pins three GHCR digests for Studio, the image worker and the programmable guest runtime.

## Choosing an image channel

The [OCI workflow](../.github/workflows/container-image.yml) publishes Studio, the image worker and the guest runtime as a set. The PR checks build and test without publishing. A manual OCI dispatch builds Studio for diagnostics only.

| Push                            | GHCR tags for each image                                      | APT and Pages         |
| ------------------------------- | ------------------------------------------------------------- | --------------------- |
| `develop`                       | `edge`, `sha-<commit>`                                        | No                    |
| `main`                          | `main`, `sha-<commit>`                                        | No                    |
| `rc/studio-programmability.5.2` | `rc-studio-programmability.5.2`, `sha-<commit>`               | No                    |
| `vX.Y.Z`                        | Numeric release with its `v` prefix, `latest`, `sha-<commit>` | When configured below |

The registry owner follows the repository that receives the push. A fork tag does not publish to the upstream organisation. Verify all three digests before deploying. The workflow reuses existing commit images and promotes the three digests in order, with Studio last. Registries cannot atomically change three tags. If publication fails partway, keep the previous pinned release active and retry the same commit. APT approval covers the installer and repository. It does not gate stable container publication. Protect stable tags separately.

Run `bash deploy/test-oci-channel.sh` to check routing and promotion with local command doubles.

## Release setup

1. Reserve the repository's GitHub Pages site for APT. Deploying this workflow replaces the entire site. Select GitHub Actions as the Pages source. Use public distribution only if both the installer and images can be public. Make all three GHCR packages readable to the hosts.
2. Protect stable release tags and require trusted reviewers for the `apt-release` environment. Use a dedicated APT signing subkey. Put its ASCII-armoured private export in the environment secret `VIZZY_APT_SIGNING_KEY`. The runner needs a key usable non-interactively. Set `VIZZY_APT_FINGERPRINT` to the uppercase 40-character primary fingerprint. Publish the fingerprint independently.
3. Set repository variable `VIZZY_APT_URL` to the actual HTTPS Pages root including the project path. Without this variable all three images still publish, and the APT and Pages jobs stay disabled. Only enable it once signing and Pages are ready.
4. Push one protected stable tag at a time, in increasing order, for example `v1.2.3`. The packaging job accepts numeric three-part versions only. It uploads the installer and checksum to GitHub Releases and publishes a flat, signed, single-version APT repository. Keep previous releases and GHCR digests available for recovery. Retry a failed Pages deployment from its job. Never reuse a released version for different image digests.

## Install a node

Download the DEB from the trusted release. Verify its SHA-256 against a value obtained via a trusted channel. The initial DEB establishes trust in subsequent signed indexes. Check the embedded public key before installation.

```sh
dpkg-deb --fsys-tarfile ./vizzy_1.2.3_amd64.deb | tar -xO ./usr/share/keyrings/vizzy.gpg | gpg --show-keys --fingerprint
sudo apt install ./vizzy_1.2.3_amd64.deb
sudo vizzy setup --interface ens192
sudo vizzy status
```

Reserve the account name `vizzy` and home `/var/lib/vizzy`. Setup enables its systemd user manager across reboots. Use a stable private host IPv4 address. Omit the interface for a single unambiguous address or use `--address 10.0.0.11` on a multihomed interface. Address selection happens during setup. The same address is published and advertised to MongoDB. Permit TCP 3000 from the load balancers and 43100 only between peers on an encrypted private network. Check routing in both directions. No container DNS is needed.

Supply the MongoDB URI, session secret, configuration encryption key, cluster secret and public URL. Use the same respective values on every host. For automation, pass a protected, newline-delimited file of literal KEY=value assignments without shell quoting through standard input.

```sh
sudo vizzy setup --interface ens192 --stdin < /secure/vizzy.env
```

Include `SERVER_DATABASE_URL`, `SERVER_AUTH_SECRET`, `SERVER_CONFIG_ENCRYPTION_KEY`, `VIZZY_CLUSTER_SECRET` and `VITE_BASE_URL`. Interactive setup also prompts for the five [shared storage settings](SHARED_STORAGE.md) and a common `IMAGE_DEEP_ZOOM_NODE_ID` for workers sharing a bucket. For local tiles use `--stdin`, omit all S3 settings and share the same data volume between the worker and gateway. The local pool defaults to the host IP. Setup checks storage configuration before writing files. Studio ships FFmpeg in its image. Both containers mount the node's persistent `vizzy-data` volume. The worker receives database, image, data and storage settings only.

Setup writes protected environment files under `/var/lib/vizzy`. Back them up securely. If the host address changes, drain the node, update `VIZZY_CLUSTER_HOST` in `studio.env` and activate again. Keep node and pool IDs stable. If initial startup fails after configuration, use `sudo vizzy logs`, correct the issue and retry with `sudo vizzy activate`.

## Execution supervisor

Only Studio sees the local socket directory, mounted read-only under `/run/vizzy`. Its mapped UID connects through the socket inside that directory. The host account's home must remain private (0700). Never mount the Podman engine socket into Studio or a guest. The supervisor uses the same dedicated rootless account as the deployment CLI. It has authority over that account's containers. It receives no database or storage credentials through the protocol.

One connection reserves one container. The supervisor starts two warm guests, replenishes the pool every two seconds and caps starting, active and retiring containers at eight per node. These are initial defaults. A guest can handle repeated calls for one session and is destroyed on disconnect, timeout or failure. Studio retains the existing MongoDB leases, checkpoints and task scheduling. A configured but unreachable socket fails closed. Native installations without the socket still use the Bubblewrap runner.

Each guest has a read-only root, an 8 MiB temporary directory, no host volumes, no external networking and limits of one CPU, 256 MiB RAM, zero swap and 48 processes. Delegate CPU, memory and pids controllers to the rootless systemd user manager. Guest startup checks the effective limits before accepting project code. The existing five-second call and twelve-second idle deadlines apply.

Use `sudo vizzy status` for pool counts and `sudo vizzy doctor` to request a fresh guest. After supervisor restart the agent removes leftover labelled containers. Test a supervisor restart, task recovery and a wall failover in staging before enabling production traffic.

## Upgrade and recovery

```sh
sudo apt update
sudo apt install --only-upgrade vizzy
sudo vizzy status
```

APT replaces the executable, signing material and available image references. The running supervisor keeps its current code until restart. A reboot or service restart uses the newly installed executable. The active Quadlets remain unchanged even across reboot. Drain one node from the load balancers and allow its running jobs to finish before activating.

```sh
sudo vizzy activate
sudo vizzy status
sudo vizzy logs
```

Activation pulls missing digests first, regenerates the user Quadlets and restarts the supervisor, Studio and worker. It checks both HTTP listeners, the worker heartbeat and a guest handshake. Those checks do not prove cluster membership. Verify [peer connectivity and wall routing](CLUSTER_STAGING.md) before returning the node to service. Confirm protocol and schema compatibility before mixing versions.

On failed readiness the CLI attempts to restore the previously active images. Use `sudo vizzy rollback` to switch back manually. This restores image references only. It does not undo database changes or downgrade the DEB. Removing the package retains the service account, credentials and data for recovery.

## Local verification

Run `bun test apps/agent/tests` and `bash deploy/debian/test.sh` on Linux with apt-utils, GnuPG, Bun 1.4.5 and dpkg. Set `QUADLET=/usr/libexec/podman/quadlet` to check generated systemd units. The test builds two versions with an ephemeral key, uses isolated APT state, checks tamper rejection and runs the compiled CLI. The default test does not install packages. The disposable CI runner also installs, upgrades and purges the DEB, and runs `deploy/debian/guest-smoke.ts` against a locally built rootless Podman image. The agent suite simulates activation failure.

## Deployment validation

On disposable WSL 2 installations of Ubuntu 26.04.1 (Podman 5.7) and 24.04 we installed and upgraded local DEBs and ran workspace compilation and deadline tests against the packaged supervisor with real rootless guests. On 26.04 we built Studio, the image worker and guest runtime from source with rootless Podman. The CLI activated the three digest-pinned images. We checked the worker health command, HTTP response, a SeaweedFS object round trip, and a guest invocation from inside Studio as its app user. MongoDB and SeaweedFS ran in a disposable private Podman network. These tests used local images and a test signing key.

Before rollout repeat on a native 26.04 staging host with the release digests. Check startup after reboot, advertised host address from a peer, health checks, storage access, draining and rollback. WSL uses a different kernel. Verify access to the actual registry, signing keys and shared bucket separately.

## Disposable Ubuntu 26.04 package rehearsal

On the Linux build host use a new absolute output directory. The package test checks the signed index, checks that a modified index is rejected and exports two temporary packages with generated units. It keeps the temporary signing key outside the export.

```sh
bash deploy/debian/test.sh --prepare-vm "$PWD/vizzy-vm-fixture"
```

Attach the contents of that directory as read-only data to a new amd64 KVM guest using an Ubuntu 26.04 cloud image. Verify the publisher signature and SHA256SUMS before booting. Give it a writable disposable disk, systemd and access to Ubuntu package mirrors. Alternatively include the matching Ubuntu packages for Podman and its dependency closure in a folder named `dependencies` alongside the two fixture packages. The guest must have no prior Vizzy installation. In the guest only, use the mount point below or adjust it to match the device.

```sh
sudo touch /run/vizzy-disposable-guest
sudo bash /mnt/drill/vm-lifecycle.sh
```

The script installs the test DEB, checks rootless Podman as the service user, generates Quadlet units in dry-run mode and verifies that the account and a marker file survive upgrade and downgrade. It ends by purging the package. Destroy the disposable guest afterwards. The fixture digests are placeholders. This does not activate Studio or perform a data migration. Rehearse live activation and recovery separately with the actual release digests and disposable storage.
