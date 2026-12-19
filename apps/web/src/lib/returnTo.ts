const HERE = 'http://vizzy.invalid';

/**
 * Where sign-in returns a person (PLT-06): the page they came from, as a path on this site only.
 * Anything else (another origin, a protocol-relative or backslash address, the sign-in and first-run
 * pages themselves) falls back to the project list.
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
    return url.pathname + url.search + url.hash;
}
