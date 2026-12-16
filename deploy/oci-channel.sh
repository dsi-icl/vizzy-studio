#!/usr/bin/env bash
set -euo pipefail
stable=false
case "$GITHUB_REF" in
    refs/heads/main) channel=main ;;
    refs/heads/develop) channel=edge ;;
    refs/tags/rc/*)
        channel="rc-${GITHUB_REF#refs/tags/rc/}"
        [[ $channel =~ ^rc-[a-zA-Z0-9][a-zA-Z0-9._-]{0,124}$ ]] || exit 1 ;;
    refs/tags/v*)
        channel=${GITHUB_REF#refs/tags/}
        [[ $channel =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || exit 1
        stable=true ;;
    *) channel= ;;
esac
printf 'channel=%s\nstable=%s\n' "$channel" "$stable"
