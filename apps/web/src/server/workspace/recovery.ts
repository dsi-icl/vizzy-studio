import { auth } from '@repo/auth/auth';
import { recoveryKeys } from '@repo/db/config';
import { env } from '@repo/env';

import { digest, WorkspaceError } from './store';

// Only reached after normal source branch and project edit checks. Do not
// accept device, Portal, Git or impersonation privileges for local recovery.
export async function issueRecovery(request: Request, email: string, source: string) {
    const origin = request.headers.get('origin');
    const url = new URL(request.url);
    const denied = () => new WorkspaceError('Draft recovery locked', 403);
    if (
        !origin ||
        origin === 'null' ||
        (origin !== url.origin && origin !== new URL(env.VITE_BASE_URL).origin) ||
        request.headers.get('sec-fetch-site') !== 'same-origin' ||
        request.headers.get('sec-fetch-dest') !== 'empty' ||
        request.headers.has('authorization') ||
        url.search
    )
        throw denied();
    const site = new URL(origin);
    if (site.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(site.hostname))
        throw denied();
    const session = await auth.api.getSession({
        headers: request.headers,
        query: { disableCookieCache: true, disableRefresh: true }
    });
    if (
        !session?.user?.id ||
        session.user.email !== email ||
        session.user.banned ||
        !session.session.id ||
        session.session.impersonatedBy
    )
        throw denied();
    const expires = +new Date(session.session.expiresAt);
    if (!Number.isFinite(expires) || expires <= Date.now()) throw denied();
    const scope = digest(session.user.id + '/' + source);
    const binding = digest('recovery-session:' + session.session.id + ':' + scope);
    const expected = request.headers.get('x-vizzy-binding');
    if (scope !== request.headers.get('x-vizzy-scope') || (expected && binding !== expected))
        throw denied();
    const { generation, keys } = await recoveryKeys(scope);
    const headers = {
        'Cache-Control': 'private, no-store',
        'Content-Type': 'application/octet-stream',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'X-Vizzy-Binding': binding,
        'X-Vizzy-Expiry': String(expires),
        'X-Vizzy-Generation': String(generation)
    };
    if (expected && request.headers.get('x-vizzy-generation') === String(generation))
        return new Response(null, { status: 204, headers });
    return new Response(new Uint8Array(Buffer.concat(keys)), { headers });
}
