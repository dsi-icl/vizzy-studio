import { test, expect } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';

import { reportPage, projectReport, recentActivity, operationHistory } from './governance';
import { jobCounts } from './jobCounts';
import { claimMaintenance, inspectAssets, inspectProjects } from './libraryMaintenance';
import { libraryReader } from './libraryStorage';
import { processingPage, retryJob } from './operations';
import { matchingIds, editLibrary, staffOptions } from './projectLibrary';

const uri = process.env.LIBRARY_TEST_MONGO;
// CI provides a replica set. A missing URI there must fail instead of skipping.
if (process.env.CI && !uri) throw Error('Set LIBRARY_TEST_MONGO to a disposable replica set');
test.skipIf(!uri)(
    'shared indexing, project reviews, storage, staff permissions and job recovery',
    async () => {
        const dir = await mkdtemp(join(tmpdir(), 'library-review-'));
        const one = new MongoClient(uri!);
        const two = new MongoClient(uri!);
        const db = one.db('governance_' + new ObjectId());
        const other = two.db(db.databaseName);
        const admin = { role: 'admin', email: 'admin@example.org' };
        const operator = { role: 'operator', email: 'other@example.org' };
        try {
            const lease = await Promise.all([
                claimMaintenance(db, 'test', 'a'),
                claimMaintenance(other, 'test', 'b')
            ]);
            expect(lease.filter(Boolean)).toHaveLength(1);
            const ids = [];
            for (let i = 0; i < 2; i++) {
                const _id = new ObjectId();
                const head = new ObjectId();
                ids.push(String(_id));
                await projectLibraryCollections(db).projects.insertOne({
                    _id,
                    name: 'Demo ' + i,
                    createdAt: 1,
                    updatedAt: 1,
                    collaborators: i ? [{ email: operator.email, role: 'owner' }] : [],
                    headCommitId: head
                });
                await projectLibraryCollections(db).commits.insertOne({
                    _id: head,
                    projectId: _id,
                    content: {
                        slides: [
                            {
                                id: 'intro',
                                name: 'A sufficiently long duplicate example',
                                layers: [{ type: 'image', url: '/api/assets/not-found.png' }]
                            }
                        ]
                    }
                });
                await projectLibraryCollections(db).assets.insertOne({
                    projectId: _id,
                    url: i + '.png',
                    size: 5
                });
                await writeFile(join(dir, i + '.png'), 'hello');
            }
            await inspectProjects(db, ids);
            expect((await inspectAssets(db, 'test', libraryReader(dir))).pending).toBe(2);
            // This reader has no filesystem path. Transient failures must leave
            // previously observed originals and their checks intact.
            const remote = {
                size: async () => 5,
                stream: async () => new Blob(['hello']).stream()
            };
            await inspectAssets(other, 'test', remote);
            const failure = await inspectAssets(db, 'test', {
                ...remote,
                size: async () => {
                    throw Error('Offline');
                }
            }).catch((error: unknown) => error);
            expect(failure).toBeInstanceOf(Error);
            expect((failure as Error).message).toBe('Offline');
            expect(
                await operationsCollections(db).inspections.countDocuments({ missing: true })
            ).toBe(0);

            expect(await operationsCollections(db).jobs.countDocuments()).toBe(2);
            const report = await projectReport(other, admin);
            expect(report[0]).toMatchObject({ bytes: 5, missing: 1, assets: 1 });
            expect(report[0]!.duplicates).toHaveLength(2);
            expect(report[0]!.duplicates).toEqual(report[1]!.duplicates);
            expect((await projectReport(db, operator))[0]?.missing).toBe(0);
            expect(await matchingIds(other, { review: 'duplicates' }, operator)).toEqual([]);
            expect(await matchingIds(other, { review: 'ownerless' }, admin)).toEqual([ids[0]!]);
            const saved = await editLibrary(db, admin.email, {
                action: 'create',
                item: {
                    kind: 'view',
                    smart: true,
                    shared: true,
                    name: 'Review',
                    filters: { review: 'ownerless' }
                }
            });
            const view = (await staffOptions(other, operator.email)).items.find(
                (d) => d.id === saved
            );
            if (view?.kind !== 'view' || !view.smart) throw Error('Smart collection missing');
            await projectLibraryCollections(db).projects.updateOne(
                { _id: new ObjectId(ids[0]) },
                { $set: { collaborators: [{ role: 'owner', email: admin.email }] } }
            );
            expect(await matchingIds(other, view.filters, admin)).toEqual([]);
            await operationsCollections(db).audits.insertOne({
                projectId: new ObjectId(ids[0]),
                action: 'PROJECT_UPDATE',
                actorId: admin.email,
                createdAt: 123
            });
            expect(await recentActivity(db, ids[0]!, operator)).toEqual([]);
            expect(await recentActivity(db, ids[0]!, admin)).toHaveLength(1);
            await operationsCollections(db).audits.insertMany(
                [1, 2].map((n) => ({
                    action: 'LIBRARY_BATCH_RESULT',
                    createdAt: n,
                    resourceId: 'op',
                    actorId: admin.email,
                    changes: { type: 'archive', total: n, skipped: ['a'] }
                }))
            );
            expect((await operationHistory(other))[0]).toMatchObject({ total: 3, skipped: 2 });
            const grouped = await reportPage(db, admin, {
                section: 'storage',
                group: 'owner',
                term: '',
                page: 0
            });
            expect(grouped.groups).toHaveLength(2);
            expect(grouped.rows).toEqual([]);
            expect(grouped.summary.bytes).toBe(10);
            await projectLibraryCollections(db).projects.insertMany(
                Array.from({ length: 22 }, (_, n) => ({ name: 'Page ' + n }))
            );
            const reportQuery = {
                section: 'health' as const,
                group: 'project' as const,
                term: 'Page',
                page: 0
            };
            const first = await reportPage(db, admin, reportQuery);
            const second = await reportPage(db, admin, { ...reportQuery, page: 1 });
            expect(first.rows).toHaveLength(20);
            expect(first.more).toBe(true);
            expect(second.rows).toHaveLength(2);
            expect(second.more).toBe(false);
            expect(new Set([...first.rows, ...second.rows].map((p) => p.id)).size).toBe(22);
            const failed = await operationsCollections(db).jobs.findOneAndUpdate(
                {},
                { $set: { status: 'failed', error: 'private path', attempts: 3 } }
            );
            const page = await processingPage(other, 'test', { state: 'failed', page: 0 }, false);
            expect(page.jobs[0]?.detail).not.toContain('private path');
            const retries = await Promise.allSettled([
                retryJob(db, String(failed!._id)),
                retryJob(other, String(failed!._id))
            ]);
            expect(retries.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
            const now = Date.now();
            const jobs = operationsCollections(db).jobs;
            await jobs.insertMany(
                [0, 1, 2].map((i) => ({
                    status: 'completed',
                    type: 'process_image_asset',
                    completedAt: new Date(now - i * 60000)
                }))
            );
            expect((await jobCounts(db, {}, now)).get('completed')).toBe(3);
            await jobs.insertOne({
                status: 'completed',
                type: 'process_video_asset',
                completedAt: new Date(now + 1)
            });
            expect((await jobCounts(db, {}, now + 100)).get('completed')).toBe(4);
            expect(
                (await jobCounts(db, { type: 'process_video_asset' }, now + 130000)).get(
                    'completed'
                )
            ).toBe(1);
            expect((await jobCounts(db, {}, now + 135000)).get('completed')).toBe(4);
            expect((await jobCounts(db, { _id: failed!._id })).get('queued')).toBe(1);
            expect(
                await operationsCollections(db).jobs.findOne({ _id: failed!._id })
            ).toMatchObject({
                status: 'queued',
                attempts: 0
            });
        } finally {
            await db.dropDatabase();
            await one.close();
            await two.close();
            await rm(dir, { recursive: true });
        }
    },
    60000
);
