#!/usr/bin/env bash
# Exercise the actual job scripts with local fixtures. No live registry writes.
set -euo pipefail
root=$PWD
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export GITHUB_REPOSITORY=dsi-icl/vizzy-studio GITHUB_REF_NAME=sdk-v0.8.1 RUNNER_TEMP="$tmp"
export GITHUB_OUTPUT="$tmp/outputs" GITHUB_STEP_SUMMARY="$tmp/summary"
bun --no-env-file -e '
const jobs=Bun.YAML.parse(await Bun.file(".github/workflows/publish-sdk.yml").text()).jobs;
for (const name of ["reconcile","approved","mirror","release"]) {
  const script=jobs[name].steps.find(step=>step.run)?.run;
  if(!script)throw Error("Missing SDK job "+name);
  await Bun.write(process.env.RUNNER_TEMP+"/"+name+".sh",script);
}'
cd "$tmp"
git init -q
git config user.name Fixture
git config user.email fixture@example.invalid
git config commit.gpgsign false
git config tag.gpgsign false
mkdir -p packages/sdk/dist
for version in 0.8.0 0.8.1; do
    printf '{"name":"@dsi-icl/vizzy-sdk","version":"%s"}' "$version" > packages/sdk/package.json
    if [[ $version == 0.8.1 ]]; then
        echo 'export function added(): void;' > packages/sdk/index.d.ts
    else
        echo 'export function removed(): void;' > packages/sdk/index.d.ts
    fi
    git add packages/sdk
    git commit -qm "SDK $version"
    git tag -a "sdk-v$version" -m "SDK $version"
done
node "$root/tooling/testing/sdk-release-notes.mjs" "$GITHUB_REF_NAME" > notes.md
grep -Fq 'Added in `index.d.ts` — `added`' notes.md
grep -Fq 'Removed in `index.d.ts` — `removed`' notes.md

gh() {
    case "$*" in
        api*releases*) echo sdk-v0.7.0 ;;
        api*tags*) printf '%s\n' sdk-v0.7.0 sdk-v0.8.0 sdk-v0.8.1 sdk-v0.8.2 sdk-v0.8.3 v1.0.0 ;;
        'workflow run '*) echo "$*" >> dispatched ;;
        'release view '*) [[ -f created ]] || return 1; echo '{"isDraft":false}' ;;
        'release create '*) echo "$*" >> created ;;
        *) return 1 ;;
    esac
}
curl() {
    if [[ "$*" == *http_code* ]]; then echo 404
    else echo '{"versions":{"0.7.0":{},"0.8.0":{},"0.8.1":{},"0.8.2":{}}}'; fi
}
sleep() { :; }
npm() {
    case "$1" in
        view) if [[ -f published ]]; then echo '"0.8.1"'; else echo '{"error":{"code":"E404"}}'; return 1; fi ;;
        publish) echo "$*" >> published ;;
        pack) cp registry.tgz dsi-icl-vizzy-sdk-0.8.1.tgz ;;
        *) return 1 ;;
    esac
}
export -f gh curl sleep npm
printf fixture > vizzy-sdk.tgz
cp vizzy-sdk.tgz packages/sdk/dist/
cp vizzy-sdk.tgz registry.tgz
DIGEST=$(sha512sum vizzy-sdk.tgz | cut -d ' ' -f 1)
export DIGEST
bash approved.sh
test ! -s outputs
grep -q 'Awaiting npm approval' summary
bash reconcile.sh
test "$(wc -l < dispatched)" -eq 1
grep -q -- '--ref sdk-v0.8.2 -f operation=mirror' dispatched
for attempt in 1 2; do
    bash mirror.sh
    bash release.sh
done
test "$(wc -l < published)" -eq 1
test "$(wc -l < created)" -eq 1
printf different > registry.tgz
if bash mirror.sh >/dev/null 2>&1; then echo 'Accepted mismatched mirror' >&2; exit 1; fi
echo 'PASS SDK notes, delayed approval, selective dispatch, idempotent publication and mirror mismatch'
