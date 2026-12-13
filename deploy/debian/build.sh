#!/bin/bash
# Run in a clean output directory with a dedicated signing key in GNUPGHOME.
set -euo pipefail
umask 022
src=$(dirname "$(realpath "$0")")
: "${APT_URL:?}" "${APT_FINGERPRINT:?}" "${VERSION:?}" "${STUDIO:?}" "${WORKER:?}"
[[ $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ $APT_URL =~ ^https://[a-zA-Z0-9.-]+(/[a-zA-Z0-9._-]+)*/?$ ]]
[[ $APT_FINGERPRINT =~ ^[A-F0-9]{40}$ ]]
for image in "$STUDIO" "$WORKER" "${RUNTIME:?}"; do
    [[ $image =~ ^ghcr.io/[a-z0-9._-]+/vizzy-[a-z-]+@sha256:[0-9a-f]{64}$ ]]
done
mkdir pkg site
mkdir -p pkg/usr/bin
bun build --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig \
    "$src/../../apps/agent/src/index.ts" --outfile pkg/usr/bin/vizzy
pkg/usr/bin/vizzy --help
install -Dm755 "$src/postinst" pkg/DEBIAN/postinst
install -Dm755 "$src/prerm" pkg/DEBIAN/prerm
mkdir -p pkg/usr/share/{vizzy,keyrings} pkg/etc/apt/sources.list.d
printf '%s\n' "$VERSION" "$STUDIO" "$WORKER" "$RUNTIME" >pkg/usr/share/vizzy/release
gpg --batch --export-options export-minimal --export "$APT_FINGERPRINT" >pkg/usr/share/keyrings/vizzy.gpg
test -s pkg/usr/share/keyrings/vizzy.gpg
cp pkg/usr/share/keyrings/vizzy.gpg site/
cat >pkg/etc/apt/sources.list.d/vizzy.sources <<EOF
Types: deb
URIs: ${APT_URL%/}/
Suites: ./
Architectures: amd64
Signed-By: /usr/share/keyrings/vizzy.gpg
EOF
echo /etc/apt/sources.list.d/vizzy.sources >pkg/DEBIAN/conffiles
cat >pkg/DEBIAN/control <<EOF
Package: vizzy
Version: $VERSION
Architecture: amd64
Maintainer: Vizzy maintainers <noreply@github.com>
Section: admin
Priority: optional
Depends: podman (>= 4.9), uidmap, passt, slirp4netns, dbus-user-session, systemd, systemd-sysv, iproute2, util-linux, ca-certificates, passwd
Description: Rootless Vizzy Studio, worker and execution supervisor
EOF
dpkg-deb -Zzstd -z5 --root-owner-group --build pkg "site/vizzy_${VERSION}_amd64.deb"
cd site
apt-ftparchive packages . >Packages
gzip -9nc Packages >Packages.gz
apt-ftparchive -o APT::FTPArchive::Release::Origin=Vizzy release . >../Release
mv ../Release .
gpg --batch --local-user "$APT_FINGERPRINT" --clearsign -o InRelease Release
gpgv --keyring "$PWD/vizzy.gpg" InRelease
sha256sum *.deb >SHA256SUMS
