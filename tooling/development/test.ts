import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { MongoClient } from 'mongodb';
import sharp from 'sharp';

import { assetKey, tileKey, type ObjectStore } from '../../apps/web/src/lib/assetStorage';
import { checkPrograms } from '../../apps/web/src/lib/releaseChecks';
import { LayerSchema, SlideProgramSchema, type Layer } from '../../apps/web/src/lib/types';
import { developmentCollections } from '../../packages/db/src/collections/development.collection';
import { discover, kinds } from '../../packages/sdk/discovery';
import { uri, ports } from './catalog';
import { seed, grantDevInputs } from './seed';
const client = new MongoClient(uri);
const name = 'vizzy_dev_test_' + randomBytes(12).toString('hex');
const db = client.db(name);
const records = developmentCollections(db);
const files = new Map<string, Blob>();
const store = {
    async put(key: string, value: Blob) {
        files.set(key, value);
    },
    async read(key: string) {
        return new Response(files.get(key));
    },
    async size(key: string) {
        return files.get(key)?.size ?? null;
    }
} as ObjectStore;
const key = randomBytes(32).toString('hex');
try {
    const result = await seed(client, db, store, key);
    assert.deepEqual(result, { users: 4, walls: 5, projects: 12, workspaces: 4 });
    assert.equal(await records.devices.countDocuments(), 0);
    assert.equal(await records.commits.countDocuments(), 20);
    assert.equal(await records.assets.countDocuments(), 9);
    const lab = await records.projects.findOne({ name: 'Screen Sync Lab' });
    const wall = await records.walls.findOne({ wallId: 'dev-lab' });
    assert(lab && wall);
    const { screenWidth: x, screenHeight: y, rows, columns } = wall.layoutTemplate;
    assert.deepEqual([columns, rows], [2, 2]);
    const coordinates = await records.projects.findOne({ name: 'Wall Coordinates' });
    assert(coordinates);
    assert.deepEqual(coordinates.stages[0].layout, wall.layoutTemplate);
    const heads = await records.workspaceHeads.find().toArray();
    const source = heads.find((head) => String(head._id) === String(coordinates._id));
    assert(source?.commit);
    assert.deepEqual(discover(source.files.map((file: { path: string }) => file.path)), [
        { kind: 'application', name: 'Project', path: 'project/screen.tsx' }
    ]);
    assert.deepEqual(lab.stages[0].layout, wall.layoutTemplate);
    const published = await records.commits.findOne({ projectId: lab._id, isMutableHead: false });
    assert(published);
    const types = new Set<string>();
    const expected: Record<Layer['type'], boolean> = {
        background: true,
        web: true,
        video: true,
        image: true,
        text: true,
        shape: true,
        line: true,
        map: true
    };
    assert(
        !LayerSchema.safeParse({
            type: 'graph',
            numericId: 1,
            config: published.content.slides[0].layers[0].config
        }).success
    );
    for (const slide of published.content.slides) {
        if (slide.program) SlideProgramSchema.parse(slide.program);
        for (const raw of slide.layers) {
            const layer = LayerSchema.parse(raw);
            types.add(layer.type);
            const c = layer.config;
            for (const frame of c.motion?.frames ?? [{ dx: 0, dy: 0 }]) {
                assert(
                    Math.abs(c.cx + frame.dx - x) < c.width / 2 &&
                        Math.abs(c.cy + frame.dy - y) < c.height / 2,
                    slide.name + ' misses a seam'
                );
            }
            if (layer.type === 'video') assert.equal(layer.playback.status, 'playing');
            if (layer.type === 'image' && layer.deepZoom) {
                const image = layer.deepZoom;
                const { sourceId, maxZoom, tileSize } = image.tiles;
                assert(files.has(assetKey(image.previewUrl)));
                for (let z = 0; z <= maxZoom; z++) {
                    const span = tileSize * 2 ** (maxZoom - z);
                    for (let x = 0; x < image.width / span; x++)
                        for (let y = 0; y < image.height / span; y++) {
                            const tile = files.get(tileKey({ sourceId, x, y, z }));
                            assert(tile);
                            const info = await sharp(await tile.arrayBuffer()).metadata();
                            assert.deepEqual(
                                [info.format, info.width, info.height],
                                ['webp', 512, 512]
                            );
                        }
                }
            }
        }
    }
    assert.deepEqual(types, new Set(Object.keys(expected)));
    assert.equal([...files.keys()].filter((p) => p.startsWith('tiles/')).length, 17);
    const media = await records.assets.find({ projectId: lab._id }).toArray();
    const still = media.find((f) => f.name === 'Target.png');
    assert.deepEqual(still?.sizes, [320, 640, 1280]);
    for (const item of media) {
        assert.equal(files.get(assetKey(item.url))?.size, item.size);
        for (const width of item.sizes ?? []) {
            const variant = files.get(assetKey(item.url.replace('.png', '_' + width + '.webp')));
            assert(variant);
            assert.equal((await sharp(await variant.arrayBuffer()).metadata()).width, width);
        }
    }
    const release = await records.workspaceReleases.findOne({ _id: String(published._id) });
    assert(release);
    const blob = files.get('workspaces/' + lab._id + '/objects/' + release.artifact);
    assert(blob);
    const bundle = JSON.parse(await blob.text());
    assert.equal(bundle.commit, release.source);
    checkPrograms(published.content, bundle.programs);
    if (process.argv.includes('--media'))
        await (await import('./seamBrowser')).checkSeamBrowser(files, bundle.programs);
    const kindsSeen = new Set<string>();
    for (const head of heads) {
        for (const entry of discover(head.files.map((f: { path: string }) => f.path)))
            kindsSeen.add(entry.kind);
    }
    assert.deepEqual(kindsSeen, new Set(kinds));
    const c = records.config;
    assert((await c.findOne({ key: 'smtp.pass' }))?.secret);
    await c.updateOne({ key: 'smtp.host' }, { $set: { value: 'preserved' } });
    await records.projects.updateOne({ name: 'Welcome to Vizzy' }, { $set: { name: 'Preserved' } });
    await records.walls.updateOne({ wallId: 'dev-lab' }, { $set: { notes: 'Preserved' } });
    await records.user.updateOne(
        { role: 'admin' },
        { $set: { email: 'existing@example.test', name: 'Existing administrator' } }
    );
    const snapshot = async () =>
        Promise.all(
            (
                [
                    'projects',
                    'user',
                    'config',
                    'commits',
                    'assets',
                    'walls',
                    'workspaceReleases',
                    'workspaceHeads'
                ] as const
            ).map((n) => records[n].find().sort({ _id: 1 }).toArray())
        );
    const project = (await records.projects.findOne({ devSeed: 1 }))!._id;
    const sample = [{ name: 'ticker', url: 'wss://example.invalid' }];
    await grantDevInputs(client, db, project, sample);
    await assert.rejects(
        grantDevInputs(client, db, project, [
            { name: 'other', url: 'wss://example.invalid' },
            { name: 'ticker', url: 'wss://changed.invalid' }
        ]),
        /Conflicting/
    );
    assert.equal(
        await records.config.countDocuments({ key: 'workspace-input.' + project + '.other' }),
        0
    );
    const before = await snapshot();
    assert.deepEqual(await seed(client, db, store, key), {
        users: 0,
        walls: 0,
        projects: 0,
        workspaces: 0
    });
    await grantDevInputs(client, db, project, sample);
    assert.deepEqual(await snapshot(), before);
    await records.config.updateOne(
        { key: 'workspace-input.' + project + '.ticker' },
        { $set: { value: false } }
    );
    await assert.rejects(grantDevInputs(client, db, project, sample), /revoked/);
    if (process.argv.includes('--imports'))
        for (const k of Object.keys(ports) as (keyof typeof ports)[]) {
            console.log(k, await seed(client, db, store, key, k));
        }
    console.log('Fresh setup, real Mongo transactions, Git heads and preservation passed');
} finally {
    await db.dropDatabase();
    await client.close();
}
