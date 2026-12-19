const HERE = 'http://vizzy.invalid';

/**
 * Where sign-in returns a person (PLT-06): the page they came from, as a path on this site only.
 * Anything else (another origin, a protocol-relative or backslash address before or after
 * normalisation, the sign-in and first-run pages themselves) falls back to the project list.
 */
export function returnTo(value: unknown): string {
    const fallback = '/quarry';
    if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\\'))
        return fallback;
    let url: URL;
    try {
        url = new URL(value, HERE);
    } catch {
        return fallback;
    }
    if (url.origin !== HERE || /^\/(?:login|bootstrap)(?:\/|$)/.test(url.pathname)) return fallback;
    const path = url.pathname + url.search + url.hash;
    // Normalising dot segments can turn `/.//host` into `//host`, which a browser reads as
    // another origin, and an encoded slash or backslash can be decoded into one later: refuse
    // both, so only a plain path on this site is followed.
    return /^\/[/\\]/.test(path) || /%2f|%5c/i.test(url.pathname) ? fallback : path;
}

/** Sign in, then come back here: a Gallery screen keeps its full address, wall and all. */
export function signInPath(here: string) {
    return '/login?' + new URLSearchParams({ redirect: here });
}
