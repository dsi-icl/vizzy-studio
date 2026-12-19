#!/bin/bash
# Only for an empty Ubuntu VM with the two local fixture packages from test.sh.
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
[[ $EUID == 0 && $(systemd-detect-virt --vm) == kvm ]]
[[ -f /run/vizzy-disposable-guest && ! -e /var/lib/vizzy ]]
! dpkg-query -W vizzy >/dev/null 2>&1 || exit 1
export DEBIAN_FRONTEND=noninteractive
if [[ -d dependencies ]]; then
    apt-get -o Dir::Etc::sourcelist=/dev/null -o Dir::Etc::sourceparts=- install --no-install-recommends -y ./dependencies/*.deb ./vizzy_1.0.0_amd64.deb
else
    apt-get -o Acquire::Retries=3 update
    apt-get install --no-install-recommends -y ./vizzy_1.0.0_amd64.deb
fi
vizzy --help
uid=$(id -u vizzy)
test "$uid" != 0
test "$(stat -c %a /var/lib/vizzy)" = 700
runuser -u vizzy -- touch /var/lib/vizzy/rehearsal
loginctl enable-linger vizzy
for attempt in {1..30};do test -S "/run/user/$uid/bus" && break; sleep 1; done
as_vizzy(){ runuser -u vizzy -- env XDG_RUNTIME_DIR="/run/user/$uid" "$@"; }
as_vizzy podman info --format '{{.Host.Security.Rootless}}' | grep -x true
install -d -m700 -o vizzy /var/lib/vizzy/test-units
install -m600 -o vizzy units/containers/systemd/*.container /var/lib/vizzy/test-units/
as_vizzy env QUADLET_UNIT_DIRS=/var/lib/vizzy/test-units /usr/libexec/podman/quadlet -user -dryrun >/tmp/generated
grep -q '192.0.2.5:43100:43100' /tmp/generated
echo 'PASS rootless Podman and Quadlet generation'
for v in 1.1.0 1.0.0; do
    apt-get install -y --allow-downgrades "./vizzy_${v}_amd64.deb"
    test "$(dpkg-query -W -f='${Version}' vizzy)" = "$v"
    test "$(head -1 /usr/share/vizzy/release)" = "$v"
    test "$(id -u vizzy)" = "$uid"
    test -f /var/lib/vizzy/rehearsal
    echo "PASS package transition to $v with preserved user and data"
done
loginctl disable-linger vizzy
apt-get purge -y vizzy
test ! -e /usr/bin/vizzy
echo 'PASS package purge'
