#!/usr/bin/env bash
# Require a public, attested release with identical bytes before granting packages:write.
set -euo pipefail
registry=https://registry.npmjs.org
version=$(node -p 'require("./packages/sdk/package.json").version')
integrity="sha512-$(openssl dgst -sha512 -binary packages/sdk/dist/vizzy-sdk.tgz | openssl base64 -A)"
curl --fail --silent --show-error "$registry/@dsi-icl%2fvizzy-sdk/$version" |
    jq -e --arg expected "$integrity" '
        .dist.integrity == $expected and
        (.dist.attestations.provenance.predicateType | type == "string")
    ' || { echo "Missing npm release, mismatched SDK archive or missing provenance" >&2; exit 1; }

temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
cd "$temp"
echo '{"name":"sdk-verification","private":true}' > package.json
npm install --registry="$registry" --ignore-scripts --no-fund --no-audit --save-exact "@dsi-icl/vizzy-sdk@$version"
jq -e --arg expected "$integrity" '.packages["node_modules/@dsi-icl/vizzy-sdk"].integrity == $expected' package-lock.json
npm audit signatures --registry="$registry"
