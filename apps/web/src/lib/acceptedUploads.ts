import '@tanstack/react-start/server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { env } from '@repo/env';

type AcceptedUpload = {
    v: 1;
    uploadId: string;
    projectId: string;
    userEmail: string;
};

function signingSecret(): string {
    if (env.NODE_ENV === 'production' && !env.SERVER_AUTH_SECRET) {
        throw new Error('SERVER_AUTH_SECRET must be set in production');
    }
    return env.SERVER_AUTH_SECRET || 'degraded-mode-secret';
}

function sign(payload: string): Buffer {
    return createHmac('sha256', signingSecret())
        .update('accepted-tus-upload-v1\0')
        .update(payload)
        .digest();
}

/** Persist the authorization made at Tus creation with that upload's metadata. */
export function acceptUpload(
    uploadId: string,
    actor: { projectId: string; userEmail: string }
): string {
    const payload = Buffer.from(
        JSON.stringify({ v: 1, uploadId, projectId: actor.projectId, userEmail: actor.userEmail }),
        'utf8'
    ).toString('base64url');
    return `${payload}.${sign(payload).toString('base64url')}`;
}

/** A finished upload stays authorized after its creation token expires or is revoked. */
export function readAcceptedUpload(
    uploadId: string,
    acceptance: string | null | undefined
): { projectId: string; userEmail: string } | null {
    if (!acceptance) return null;
    const [payload, signature, extra] = acceptance.split('.');
    if (!payload || !signature || extra !== undefined) return null;

    const expected = sign(payload);
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) return null;

    try {
        const value = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as Partial<AcceptedUpload>;
        if (
            value.v !== 1 ||
            value.uploadId !== uploadId ||
            typeof value.projectId !== 'string' ||
            !value.projectId ||
            typeof value.userEmail !== 'string' ||
            !value.userEmail
        ) {
            return null;
        }
        return { projectId: value.projectId, userEmail: value.userEmail };
    } catch {
        return null;
    }
}
