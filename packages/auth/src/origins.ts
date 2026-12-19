/**
 * Hosts and origins the auth server accepts. Outside production a loopback address also accepts
 * its twin (`localhost` and `127.0.0.1` on the same port), so a development server answers sign-in
 * and sign-out from either address.
 */

const LOOPBACK_TWINS: Record<string, string> = {
    localhost: '127.0.0.1',
    '127.0.0.1': 'localhost'
};

function parse(value: string): URL | null {
    try {
        return new URL(value);
    } catch {
        return null;
    }
}

/** Each configured value, followed by the URLs it stands for (with its loopback twin in development). */
function expand(
    values: string[],
    fallbackBaseUrl: string,
    development: boolean
): { value: string; urls: URL[] }[] {
    const out: { value: string; urls: URL[] }[] = [];
    for (const raw of values.length > 0 ? values : [fallbackBaseUrl]) {
        const value = raw.trim();
        if (!value) continue;
        const url = parse(value);
        const urls = url ? [url] : [];
        const twin = url && development ? LOOPBACK_TWINS[url.hostname] : undefined;
        if (url && twin) {
            const other = new URL(url.origin);
            other.hostname = twin;
            urls.push(other);
        }
        out.push({ value, urls });
    }
    return out;
}

export function buildAllowedHosts(
    values: string[],
    fallbackBaseUrl: string,
    development: boolean
): string[] {
    const out = new Set<string>();
    for (const { value, urls } of expand(values, fallbackBaseUrl, development)) {
        out.add(value);
        for (const url of urls) {
            out.add(url.origin);
            out.add(url.host);
            out.add(url.hostname);
        }
    }
    return Array.from(out);
}

export function buildTrustedOrigins(
    values: string[],
    fallbackBaseUrl: string,
    development: boolean
): string[] {
    const out = new Set<string>();
    for (const { value, urls } of expand(values, fallbackBaseUrl, development)) {
        out.add(value);
        for (const url of urls) out.add(url.origin);
    }
    return Array.from(out);
}
