#!/usr/bin/env bash
set -euo pipefail
echo "$GH_TOKEN" | podman login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
tag="sha-$GITHUB_SHA"
podman build --target image-worker -t "$OWNER/vizzy-image-worker:$tag" .
podman build -f deploy/debian/Runtime.Containerfile -t "$OWNER/vizzy-runtime:$tag" deploy/debian
images=(vizzy-runtime vizzy-image-worker vizzy-studio)
for image in "${images[@]}"; do
    # A later release tag can refer to an already published branch commit.
    # Keep the original digest even if a rebuild got a different timestamp.
    ref="docker://ghcr.io/$OWNER/$image:$tag"
    if digest=$(skopeo inspect --format '{{.Digest}}' "$ref" 2>"$RUNNER_TEMP/inspect-error"); then
        [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]]
        echo "$digest" > "$RUNNER_TEMP/$image"
    elif grep -Eiq 'manifest unknown|name unknown|manifest_unknown|name_unknown' "$RUNNER_TEMP/inspect-error"; then
        podman push --digestfile "$RUNNER_TEMP/$image" "$OWNER/$image:$tag" "$ref"
    else
        cat "$RUNNER_TEMP/inspect-error" >&2
        exit 1
    fi
done
echo "studio=$(cat "$RUNNER_TEMP/vizzy-studio")" >> "$GITHUB_OUTPUT"
echo "digest=$(cat "$RUNNER_TEMP/vizzy-image-worker")" >> "$GITHUB_OUTPUT"
echo "runtime=$(cat "$RUNNER_TEMP/vizzy-runtime")" >> "$GITHUB_OUTPUT"
channels=("$CHANNEL")
if [[ "$STABLE" == true ]]; then channels+=(latest); fi
for alias in "${channels[@]}"; do
    for image in "${images[@]}"; do
        skopeo copy --preserve-digests "docker://ghcr.io/$OWNER/$image@$(cat "$RUNNER_TEMP/$image")" "docker://ghcr.io/$OWNER/$image:$alias"
    done
done
