# Vizzy SDK 0.8.1

This standalone release of [the SDK](../packages/sdk/README.md) is based on upstream commit `adc92030`. Its SDK source is identical to `1d21ec2a` in [PR #201](https://github.com/dsi-icl/vizzy-studio/pull/201). The Studio application remains on its independent release cycle.

Install after publication using `npm install --save-dev --save-exact @dsi-icl/vizzy-sdk@0.8.1`. The Vite plugin needs Bun on PATH and Vite in your project.

## Maintainer procedure

The signed `sdk-v0.8.1` tag points at the tip of `release/sdk-0.8.1`. Keep the branch tip fixed. The [release workflow](../.github/workflows/publish-sdk.yml) checks the tag, exact parent, branch and SDK tree, tests the packed SDK, then stages it on npm with provenance using the `npm-sdk` environment. Only approve the CI-generated 0.8.1 release via npm with 2FA.

CI checks for npm approval for three minutes. If approval arrives later, wait for public availability on npm and rerun **all jobs** of the original signed tag run with `gh run rerun RUN_ID --repo dsi-icl/vizzy-studio`. This selects the mirror path, verifies the rebuilt package against the public npm digest and attestations and publishes it to GitHub Packages using the `github-sdk` environment. No additional tag is required. Do not rerun while approval is pending.

This branch is for 0.8.1 only. Follow the regular SDK release procedure after integration.
