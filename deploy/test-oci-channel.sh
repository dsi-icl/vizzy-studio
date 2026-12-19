#!/usr/bin/env bash
set -euo pipefail
check(){
    [[ $(GITHUB_REF="$1" bash deploy/oci-channel.sh) == "$(printf 'channel=%s\nstable=%s' "$2" "$3")" ]]
}
check refs/heads/main main false
check refs/heads/develop edge false
check refs/heads/feature '' false
check refs/pull/201/merge '' false
check refs/tags/rc/studio-programmability.4 rc-studio-programmability.4 false
check refs/tags/v2.0.1 v2.0.1 true
for tag in v2.0.0-beta v1.01.2 v0 vx rc/foo/bar; do
    if GITHUB_REF="refs/tags/$tag" bash deploy/oci-channel.sh; then exit 1; fi
done

# Exercise promotion order with local command doubles. No registry writes.
export RUNNER_TEMP
RUNNER_TEMP=$(mktemp -d)
trap 'rm -rf "$RUNNER_TEMP"' EXIT
export GITHUB_OUTPUT="$RUNNER_TEMP/outputs" GITHUB_SHA=abc123 OWNER=example GITHUB_ACTOR=fixture GH_TOKEN=fixture
podman() {
    case "$1" in
        login) cat >/dev/null ;;
        build) return 0 ;;
        push) printf 'sha256:%064d\n' 1 >"$3" ;;
        *) return 1 ;;
    esac
}
skopeo() {
    if [[ $1 == inspect ]]; then
        if [[ ${REUSE:-} == 1 ]]; then printf 'sha256:%064d\n' 2; return; fi
        echo 'manifest unknown' >&2
        return 1
    fi
    [[ $1 == copy && $2 == --preserve-digests && $3 == *@sha256:* ]]
    echo "$4" >> "$RUNNER_TEMP/copied"
}
export -f podman skopeo
CHANNEL=main STABLE=false bash deploy/publish-images.sh
[[ $(grep -c ':main$' "$RUNNER_TEMP/copied") == 3 ]]
! grep -q ':latest$' "$RUNNER_TEMP/copied" || exit 1
CHANNEL=v2.0.1 STABLE=true REUSE=1 bash deploy/publish-images.sh
[[ $(grep -c ':latest$' "$RUNNER_TEMP/copied") == 3 ]]
[[ $(tail -1 "$RUNNER_TEMP/copied") == docker://ghcr.io/example/vizzy-studio:latest ]]
[[ $(tail -1 "$GITHUB_OUTPUT") == "runtime=sha256:$(printf '%064d' 2)" ]]
