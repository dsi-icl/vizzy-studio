import '@tanstack/react-start/server-only';
import { createHash, randomUUID } from 'node:crypto';

import { db } from '@repo/db';
import { uploadCollections } from '@repo/db/project-library';

import { UploadTransfers } from './uploadTransfers';
export const uploadTransfers = new UploadTransfers(db);
export const grantDigest = (token: string) => createHash('sha256').update(token).digest('hex');
const tokens = () => uploadCollections(db).grants;
let ready: Promise<string> | undefined;
export async function createUploadToken(projectId: string, userEmail: string) {
    await (ready ??= tokens()
        .createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
        .catch((e) => {
            ready = undefined;
            throw e;
        }));
    const token = randomUUID().replaceAll('-', '');
    const expiresAt = Date.now() + 15 * 60_000;
    await tokens().insertOne({
        _id: grantDigest(token),
        projectId,
        userEmail,
        expires: new Date(expiresAt)
    });
    return { token, expiresAt };
}
export async function validateUploadToken(token: string) {
    return validateGrantDigest(grantDigest(token));
}
export async function validateGrantDigest(digest: string) {
    const row = await tokens().findOne({ _id: digest, expires: { $gt: new Date() } });
    return row ? { projectId: row.projectId, userEmail: row.userEmail } : null;
}
export function uploadOwnerForRevocation(token: string) {
    return uploadTransfers.owner(grantDigest(token));
}
export async function revokeUploadToken(token: string, releaseOnly = false) {
    const grant = grantDigest(token);
    if (releaseOnly) await uploadTransfers.release(grant);
    else await uploadTransfers.revoke(grant);
}
