import { describe, expect, test } from 'bun:test';

import type { AccountRole } from '@repo/db/permissions';
import type { Db } from 'mongodb';

// Decision 103: failed media processing is retried by its uploader, Operators and Administrators.
const project = {
    _id: 'p1',
    createdBy: 'owner@example.test',
    collaborators: [
        { email: 'uploader@example.test', role: 'editor' as const },
        { email: 'colleague@example.test', role: 'editor' as const }
    ]
};
// Who edits which project, as canEditProject answers from the database.
const editsProject = async (actor: { email: string }, projectId: string) =>
    projectId === project._id && project.collaborators.some(({ email }) => email === actor.email);
const { retryAssetProcessing } = await import('../../src/server/processingRetry');

// A database holding one failed video job; `retried` lists the jobs queued again.
const job = '65a000000000000000000001';
const retried: string[] = [];
const failed = {
    _id: job,
    status: 'failed',
    type: 'process_video_asset',
    payload: { uploadId: 'clip' }
};
const db = {
    client: {
        withSession: (run: (s: unknown) => unknown) =>
            run({ withTransaction: (work: () => unknown) => work() })
    },
    collection: () => ({
        findOne: async () => failed,
        updateMany: async () => ({ matchedCount: 1 }),
        updateOne: async ({ _id }: { _id: unknown }) => {
            retried.push(String(_id));
            return { matchedCount: 1 };
        }
    })
} as unknown as Db;
const asset = {
    url: 'clip.mp4',
    createdBy: 'uploader@example.test',
    projectId: 'p1',
    mediaFailed: true
};
const signedIn = (email: string, role: AccountRole) => ({ email, role });

describe('who may retry failed media processing', () => {
    test("an operator's retry is accepted on the server", async () => {
        retried.length = 0;
        const operator = signedIn('operator@example.test', 'operator');
        expect(await retryAssetProcessing(db, operator, asset, editsProject)).toBe(job);
        expect(retried).toEqual([job]);
    });
    test('a signed-in user who is not the uploader is refused', async () => {
        retried.length = 0;
        const colleague = signedIn('colleague@example.test', 'user');
        expect(await retryAssetProcessing(db, colleague, asset, editsProject)).toBe('forbidden');
        expect(retried).toEqual([]);
    });
    test('the uploader may retry while they still edit the project, and an administrator may', async () => {
        retried.length = 0;
        const uploader = signedIn('uploader@example.test', 'user');
        expect(await retryAssetProcessing(db, uploader, asset, editsProject)).toBe(job);
        expect(
            await retryAssetProcessing(db, uploader, { ...asset, projectId: 'p2' }, editsProject)
        ).toBe('forbidden');
        const admin = signedIn('admin@example.test', 'admin');
        expect(
            await retryAssetProcessing(db, admin, { ...asset, projectId: 'p2' }, editsProject)
        ).toBe(job);
        expect(retried).toEqual([job, job]);
    });
});
