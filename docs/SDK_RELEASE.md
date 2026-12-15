# Releasing @dsi-icl/vizzy-sdk

[Publish Vizzy SDK](../.github/workflows/publish-sdk.yml) runs in the public `dsi-icl/vizzy-studio` repository. npm is the public distribution channel. GitHub Packages is an optional mirror. Studio still serves its own matching archive for new clones. Existing presentations may use the legacy compiler import `@vizzy/sdk`. Use `@dsi-icl/vizzy-sdk` for new code.

## One-time setup

1. Merge the workflow to main. In GitHub, restrict creation of `sdk-v*` tags to release maintainers and block updates and deletions. Configure the `npm-sdk` and `github-sdk` environments to admit only tags matching `sdk-v*`. Enable required reviewers if desired. Allow this repository to publish npm packages in the GitHub organisation.
2. Use an npm account with 2FA and permission to create public packages in `@dsi-icl`. If the package already exists, skip the reservation below. Otherwise run the following once in a **new empty directory outside the repository**, using Node 26 and npm 11.21.3. [npm staged publishing](https://docs.npmjs.com/staged-publishing/) creates a public `0.0.0-stage` placeholder for a new name. Leave the local bootstrap submission pending. **Never approve the bootstrap version.**

```sh
npm login --registry=https://registry.npmjs.org
node -e "require('fs').writeFileSync('package.json',JSON.stringify({name:'@dsi-icl/vizzy-sdk',version:'0.0.0-bootstrap.0',repository:'git+https://github.com/dsi-icl/vizzy-studio.git'}))"
npm stage publish . --access public --tag bootstrap --ignore-scripts --registry=https://registry.npmjs.org
```

3. In the [npm package settings](https://www.npmjs.com/package/@dsi-icl/vizzy-sdk/access), grant the release team write access. Configure a [trusted publisher](https://docs.npmjs.com/trusted-publishers/) just before release. If settings are unavailable for the placeholder, pause and check with the npm organisation owner before proceeding.

| npm field            | Value                                                       |
| -------------------- | ----------------------------------------------------------- |
| Provider             | GitHub Actions                                              |
| Organization or user | `dsi-icl`                                                   |
| Repository           | `vizzy-studio`                                              |
| Workflow filename    | `publish-sdk.yml`                                           |
| Environment          | `npm-sdk`                                                   |
| Allowed actions      | Stage only. Disable direct publish and dist-tag management. |

4. Complete the first successful publish within **two days** of creating the trust relationship. If it expires, delete and recreate it. After verifying the first release, reject the pending bootstrap submission on npm and require 2FA with token publishing disallowed. No npm token or personal access token belongs in Actions secrets.

## Release

Update the SDK version, setup file list and integrity pins, examples and lockfile together. Verify the package locally from the repository root with Bun 1.4.4, Node 26 and Chromium installed.

```sh
bun install --frozen-lockfile --ignore-scripts
bash tooling/testing/sdk-package.sh
bun --no-env-file apps/web/tools/sdk-playground.ts packages/sdk/dist/vizzy-sdk.tgz
```

After merge, use a signing key registered with GitHub. In these examples `dsi` points to `https://github.com/dsi-icl/vizzy-studio.git`. Check the target commit before pushing. Pushing the tag starts staging.

```sh
git fetch dsi main
git log -1 FETCH_HEAD
git tag -s sdk-v0.8.0 FETCH_HEAD -m "Vizzy SDK 0.8.0"
git push dsi refs/tags/sdk-v0.8.0
```

CI requires a GitHub-verified annotated tag directly targeting a main commit with a matching stable package version. The read-only job checks the archive in a fresh consumer and in Chromium. The npm job checks its digest and uses GitHub OIDC to stage the archive with provenance. In npm's staged packages, review the version, contents and source, then approve only the CI submission with 2FA. Check the public version and provenance link to the expected commit. GitHub's tag verification and npm's build provenance are separate checks.

## Optional GitHub Packages mirror

After npm approval, run the workflow against the **same tag**.

```sh
gh workflow run publish-sdk.yml --repo dsi-icl/vizzy-studio --ref sdk-v0.8.0 -f operation=mirror
```

CI compares the rebuilt archive's SHA-512 against the public npm version, requires provenance and runs `npm audit signatures` before the GitHub job can publish with its short-lived `GITHUB_TOKEN`. Check package visibility, linked repository and Actions access after the first upload. [GitHub Packages](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry) requires authenticated installation. Only consumers using the mirror should map `@dsi-icl` to `https://npm.pkg.github.com` in their project configuration.

Use `operation=verify` to retest a tag or `operation=stage` to retry a failed submission after checking the npm queue. A mirror failure leaves npm intact. Retry only the mirror after resolving permission or registry propagation errors. Investigate digest differences before retrying. Never move a release tag or reuse a published version.
