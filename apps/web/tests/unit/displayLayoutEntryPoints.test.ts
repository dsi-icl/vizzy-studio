import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ObjectId } from 'mongodb';

// Decision 104: each entry point that saves a layout refuses a forged size no display has and
// accepts a display's, against a real database (LIBRARY_TEST_MONGO).
const uri = process.env.LIBRARY_TEST_MONGO;
// CI provides a replica set. A missing URI there must fail instead of skipping.
if (process.env.CI && !uri) throw Error('Set LIBRARY_TEST_MONGO to a disposable replica set');
// The server modules bind to the database when first imported, and other files in a whole run
// import them without one, so these tests run in their own process. Under `bun test`, Bun.argv
// names the run's first test file: this one when it runs alone, as the spawned process does.
const isolated = Bun.argv.includes(import.meta.path);
const run = test.skipIf(!uri || !isolated);
test.skipIf(!uri || isolated)(
    'entry points keep to the facility’s displays (in their own process)',
    () => {
        const child = Bun.spawnSync(
            [process.execPath, 'test', '--conditions=production', import.meta.path],
            { stderr: 'pipe' }
        );
        const report = child.stderr.toString();
        expect(report).toMatch(/ 5 pass/);
        expect(report).toContain(' 0 fail');
        expect(child.exitCode).toBe(0);
    },
    120_000
);

const display = { columns: 4, rows: 2, screenWidth: 1920, screenHeight: 1080 };
const second = { columns: 2, rows: 2, screenWidth: 1920, screenHeight: 1080 };
const forged = { columns: 3, rows: 2, screenWidth: 1920, screenHeight: 1080 };
const REFUSED = 'Choose one of the facility’s displays.';
const admin = { id: 'admin', email: 'admin@example.test', role: 'admin' as const };

let modules: {
    projects: typeof import('../../src/server/projects');
    signage: typeof import('../../src/server/signage');
    db: (typeof import('@repo/db'))['db'];
};

beforeAll(async () => {
    if (!uri || !isolated) return;
    const url = new URL(uri);
    url.pathname = '/display_layouts_' + crypto.randomUUID().replaceAll('-', '');
    process.env.SERVER_DATABASE_URL = url.toString();
    modules = {
        projects: await import('../../src/server/projects'),
        signage: await import('../../src/server/signage'),
        db: (await import('@repo/db')).db
    };
    const now = new Date();
    // oxlint-disable-next-line repo/no-direct-db-collection -- Fixtures in the disposable database.
    await modules.db.collection('walls').insertMany(
        [
            ['data-wall', display],
            ['lobby', second]
        ].map(([wallId, layoutTemplate]) => ({
            wallId,
            name: wallId,
            layoutTemplate,
            createdAt: now,
            updatedAt: now,
            _version: 2
        }))
    );
});

afterAll(async () => {
    if (!uri || !isolated) return;
    await modules.db.dropDatabase();
});

const outcome = (work: Promise<unknown>) =>
    work.then(
        () => 'saved',
        (error: Error) => error.message
    );
const newProject = (layout: typeof display) =>
    modules.projects.createProject(
        { name: 'Ocean heat', layout, collaborators: [], tags: [] } as never,
        admin.email
    );
const newLoop = (layout: typeof display) =>
    modules.signage.createSignageSlideshow(admin, {
        name: 'Loop',
        layout,
        defaultDisplayDurationMs: 10_000,
        defaultGapDurationMs: 0,
        gapMode: 'hold'
    });

describe("a layout comes from one of the facility's displays", () => {
    run('creating a project', async () => {
        expect(await outcome(newProject(forged))).toBe(REFUSED);
        const created = await newProject(display);
        expect(created.stages).toMatchObject([{ layout: display }]);
    });
    run('adding a format', async () => {
        const { id } = await newProject(second);
        const add = (layout: typeof display) =>
            modules.projects.createStage(id, { name: 'Added', layout }, admin.email);
        expect(await outcome(add(forged))).toBe(REFUSED);
        expect(await outcome(add(display))).toBe('saved');
    });
    run("changing a format's wall, while a format kept on its old size still saves", async () => {
        const { id } = await newProject(display);
        const change = (layout: typeof display, name?: string) =>
            modules.projects.updateStage(id, 'main', { layout, name }, admin.email);
        expect(await outcome(change(forged))).toBe(REFUSED);
        expect(await outcome(change(second))).toBe('saved');
        // A format made before decision 104 keeps its size when renamed.
        // oxlint-disable-next-line repo/no-direct-db-collection -- Fixtures in the disposable database.
        await modules.db
            .collection('projects')
            .updateOne({ _id: new ObjectId(id) }, { $set: { 'stages.0.layout': forged } });
        expect(await outcome(change(forged, 'Renamed'))).toBe('saved');
    });
    run('creating a signage loop', async () => {
        expect(await outcome(newLoop(forged))).toBe(REFUSED);
        expect(await outcome(newLoop(display))).toBe('saved');
    });
    run("changing a signage loop's wall", async () => {
        const loop = await newLoop(display);
        const change = (layout: typeof display) =>
            modules.signage.updateSignageSlideshow(admin, loop.id, {
                ...loop,
                layout,
                expectedUpdatedAt: loop.updatedAt
            });
        expect(await outcome(change(forged))).toBe(REFUSED);
        expect(await outcome(change(second))).toBe('saved');
    });
});
