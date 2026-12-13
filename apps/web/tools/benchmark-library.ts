// Run against a disposable replica set with LIBRARY_TEST_MONGO set.
import { projectLibraryCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';

import { inspectProjects } from '../src/server/libraryMaintenance';
import { staffPage } from '../src/server/projectLibrary';

const uri = process.env.LIBRARY_TEST_MONGO;
if (!uri) throw Error('Set LIBRARY_TEST_MONGO to a disposable database');
const one = new MongoClient(uri);
const two = new MongoClient(uri);
const db = one.db('library_benchmark_' + new ObjectId());
const peer = two.db(db.databaseName);
const actor = { role: 'admin', email: 'benchmark@example.org' };
const projects = Array.from({ length: 3000 }, (_, i) => ({
    _id: new ObjectId(),
    headCommitId: new ObjectId(),
    name: 'Presentation ' + i,
    createdAt: i,
    updatedAt: i,
    collaborators: []
}));
const commits = projects.map((p, index) => ({
    _id: p.headCommitId,
    projectId: p._id,
    content: {
        slides: Array.from({ length: 10 }, (_, i) => ({
            id: 'slide-' + i,
            name: 'Slide ' + i,
            layers: [
                {
                    type: 'text',
                    textHtml:
                        '<p>Research results ' +
                        (i === 5 && index % 25 === 0 ? 'expedition' : 'annual') +
                        '</p>'
                }
            ]
        }))
    }
}));
const search = async (label: string, source = peer) => {
    const start = performance.now();
    const page = await staffPage(
        source,
        { filters: { q: 'expedition', scope: 'draft' }, limit: 25 },
        actor
    );
    console.log(label, Math.round(performance.now() - start), 'ms', page.total, 'matches');
    if (page.total !== 120) throw Error('Incorrect result count');
};
try {
    await projectLibraryCollections(db).projects.insertMany(projects);
    await projectLibraryCollections(db).commits.insertMany(commits);
    await search('Cold', db);
    await search('Warm on second client');
    const start = performance.now();
    for (let i = 0; i < projects.length; i += 100)
        await inspectProjects(
            db,
            projects.slice(i, i + 100).map((p) => String(p._id))
        );
    console.log('Review sweep', Math.round(performance.now() - start), 'ms');
    await Promise.all([search('Concurrent A', db), search('Concurrent B')]);
} finally {
    await db.dropDatabase();
    await one.close();
    await two.close();
}
