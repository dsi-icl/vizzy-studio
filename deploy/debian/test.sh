#!/bin/bash
# Exercise a local APT client without installing software or using the host keyring.
set -euo pipefail
export LC_ALL=C
src=$(dirname "$(realpath "$0")")
tmp=$(mktemp -d)
cd "$tmp"
export GNUPGHOME="$tmp/keys" APT_URL=https://example.org/vizzy/
mkdir -m700 keys
trap 'gpgconf --kill gpg-agent; rm -rf "$tmp"' EXIT
gpg --batch --passphrase '' --quick-generate-key 'Vizzy Test <test@example.invalid>' ed25519 sign 1d
export APT_FINGERPRINT=$(gpg --with-colons --list-keys | awk -F: '$1=="fpr"{print $10; exit}')
export STUDIO=ghcr.io/test/vizzy-studio@sha256:$(printf %064d 1)
export WORKER=ghcr.io/test/vizzy-image-worker@sha256:$(printf %064d 2)
export RUNTIME=ghcr.io/test/vizzy-runtime@sha256:$(printf %064d 3)
for v in 1.0.0 1.1.0; do
    mkdir "$v"
    (cd "$v"; VERSION=$v bash "$src/build.sh")
done
dpkg-deb -R 1.0.0/site/*.deb unpacked
sh -n unpacked/DEBIAN/postinst
sh -n unpacked/DEBIAN/prerm
sed -e "s|$APT_URL|file:$tmp/1.1.0/site/|" -e "s|/usr/share/keyrings/|$tmp/unpacked/usr/share/keyrings/|" \
    unpacked/etc/apt/sources.list.d/vizzy.sources >test.sources
mkdir -p lists/partial
printf 'Package: vizzy\nStatus: install ok installed\nArchitecture: amd64\nVersion: 1.0.0\nDescription: Test\n\n' >status
opts=(-o Dir::Etc::sourcelist="$tmp/test.sources" -o Dir::Etc::sourceparts=- -o Dir::State::lists="$tmp/lists"
      -o Dir::State::status="$tmp/status" -o Dir::Cache="$tmp" -o APT::Update::Error-Mode=any)
apt-get "${opts[@]}" update
apt-cache "${opts[@]}" policy vizzy | grep 'Candidate: 1.1.0'
apt-get "${opts[@]}" download vizzy
cmp vizzy*.deb 1.1.0/site/*.deb
sed -i 's/Origin: Vizzy/Origin: Altered/' 1.1.0/site/InRelease
if apt-get "${opts[@]}" update >result 2>&1; then exit 1; fi
grep -Ei 'invalid|signature|BADSIG' result
unpacked/usr/bin/vizzy --help | grep supervisor
bun "$src/fixture.ts"
if [ -n "${QUADLET:-}" ]; then
    QUADLET_UNIT_DIRS="$tmp/.config/containers/systemd" "$QUADLET" -user -dryrun >units
    grep -F -- '192.0.2.5:43100:43100' units
    grep -F -- "$WORKER" units
fi
if [[ ${1:-} == --prepare-vm ]]; then
    # Export only disposable packages and generated units. Never copy the signing key.
    [[ ${2:-} == /* && ! -e $2 ]]
    mkdir "$2"
    cp 1.0.0/site/*.deb 1.1.0/site/*.deb "$src/vm-lifecycle.sh" "$2/"
    cp -r .config "$2/units"
elif [[ ${1:-} == --install-on-disposable-runner ]]; then
    [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
    sudo apt-get install -y ./1.0.0/site/*.deb
    sudo vizzy --help
    sudo apt-get install -y ./1.1.0/site/*.deb
    test "$(dpkg-query -W -f='${Version}' vizzy)" = 1.1.0
    sudo apt-get purge -y vizzy
fi
