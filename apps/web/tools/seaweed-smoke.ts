/// <reference types="bun" />
// Disposable loopback-only fixture. Supply a verified SeaweedFS 4.58 weed executable.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, stat, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { AwsClient } from 'aws4fetch';
import { MongoClient, ObjectId } from 'mongodb';
import sharp from 'sharp';

import { encryptValue, decryptValue } from '../../../packages/db/src/configEnvelope';
import { verifyDestination } from '../../../packages/db/src/storageDestination';
import { createObjectStore, assetReader, assetKey, tileKey } from '../src/lib/assetStorage';
import { readImageTile } from '../src/lib/serverAssetUtils';
import { createTileCache } from '../src/lib/tileCache';
import { visibleTile } from '../src/lib/visibleTile';
import { archiveProject } from './archive-project';
import { backup, restore } from './storage-archive';
import { run, scenario } from './wall-load';
import { smokeWorkspace } from './workspace-smoke';

// Resolve version-manager shims so stop() owns the queue process itself.
const nodePath = process.argv.includes('--archive-only')
    ? ''
    : execFileSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' }).trim();
const exe = process.argv[2];
const warmRounds = Number(process.env.VIZZY_WARM_BURSTS ?? 1);
assert.ok(
    Number.isInteger(warmRounds) && warmRounds >= 1 && warmRounds <= 20,
    'Expected 1–20 warm bursts'
);
if (!exe || !(await Bun.file(exe).exists()))
    throw Error('Pass the path to an existing weed executable');
const root = await mkdtemp(join(tmpdir(), 'vizzy-weed-'));
const children: ChildProcess[] = [];
const host = '127.0.0.1';
const master = host + ':29330';
const endpoint = 'http://' + host + ':29333';
const bucket = 'vizzy-' + randomUUID();
const secret = randomBytes(24).toString('hex');
const signer = new AwsClient({
    service: 's3',
    accessKeyId: 'vizzy-test',
    secretAccessKey: secret,
    region: 'us-east-1',
    retries: 0
});
async function start(dir: string, role: string, ...args: string[]) {
    await mkdir(join(root, dir));
    const child = spawn(resolve(exe), [role, '-ip=' + host, '-ip.bind=' + host, ...args], {
        windowsHide: true,
        cwd: root,
        stdio: ['ignore', 'ignore', 'pipe']
    });
    children.push(child);
    let tail = '';
    child.stderr!.on('data', (data) => (tail = (tail + data).slice(-750)));
    child.on('exit', (code) => {
        if (code && !child.killed) console.error(dir, tail.replaceAll(secret, '[redacted]'));
    });
    await once(child, 'spawn');
    return child;
}
async function stop(child: ChildProcess) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, 'exit');
    child.kill();
    // A Bun gateway can close HTTP but retain bus or database handles.
    const deadline = setTimeout(() => child.kill('SIGKILL'), 8000);
    try {
        await done;
    } finally {
        clearTimeout(deadline);
    }
}
async function wait(check: () => Promise<boolean>) {
    const end = Date.now() + 30000;
    while (Date.now() < end) {
        if (children.some((c) => !c.killed && c.exitCode !== null))
            throw Error('Storage process exited');
        if (await check().catch(() => false)) return;
        await Bun.sleep(300);
    }
    throw Error('Timed out waiting for SeaweedFS');
}
fixture: try {
    await writeFile(
        join(root, 's3.json'),
        JSON.stringify({
            identities: [
                {
                    name: 'test',
                    credentials: [{ accessKey: 'vizzy-test', secretKey: secret }],
                    actions: ['Admin', 'Read', 'Write', 'List']
                }
            ]
        }),
        { mode: 0o600 }
    );
    await start(
        'master',
        'master',
        '-port=29330',
        '-peers=none',
        '-mdir=master',
        '-volumeSizeLimitMB=64',
        '-defaultReplication=010'
    );
    await wait(async () => (await fetch('http://' + master + '/cluster/status')).ok);
    const volumes = new Map<number, ChildProcess>();
    for (const n of [1, 2, 3]) {
        const port = 29800 + n;
        volumes.set(
            port,
            await start(
                'v' + n,
                'volume',
                '-port=' + port,
                '-master=' + master,
                '-dir=v' + n,
                '-max=12',
                // Reserve a fixed amount on large development disks for this bounded fixture.
                '-minFreeSpace=3GiB',
                '-rack=rack' + n
            )
        );
    }
    await start(
        'filer',
        'filer',
        '-port=29888',
        '-master=' + master,
        '-defaultStoreDir=filer',
        '-defaultReplicaPlacement=010',
        '-s3',
        '-s3.config=s3.json',
        '-s3.port=29333',
        '-s3.port.lance=0',
        '-s3.port.iceberg=0'
    );
    await wait(async () => (await signer.fetch(endpoint + '/')).ok);
    const created = await signer.fetch(endpoint + '/' + bucket, { method: 'PUT' });
    if (!created.ok) throw Error('Bucket creation failed ' + created.status);
    console.log('S3 ready on loopback with three volume servers');
    const data = randomBytes(6 * 1024 * 1024);
    const env = {
        VIZZY_S3_ENDPOINT: endpoint,
        VIZZY_S3_BUCKET: bucket,
        VIZZY_S3_ACCESS_KEY: 'vizzy-test',
        VIZZY_S3_SECRET_KEY: secret
    };
    const store = createObjectStore(env)!;
    const other = assetReader(join(root, 'nonexistent'), createObjectStore(env));
    const source = join(root, 'test.mp4');
    await writeFile(source, data);
    await store.file(assetKey('test.mp4'), source);
    if (process.env.VIZZY_TEST_MONGO) {
        const client = await MongoClient.connect(process.env.VIZZY_TEST_MONGO);
        const sourceDb = client.db('vizzy_archive_' + randomUUID()),
            targetDb = client.db('vizzy_archive_' + randomUUID());
        const path = join(root, 'archive');
        const dest = {
            ...env,
            VIZZY_S3_BUCKET: 'restore-' + randomUUID(),
            SERVER_CONFIG_ENCRYPTION_KEY: 'test'
        };
        try {
            assert.ok(
                (await signer.fetch(endpoint + '/' + dest.VIZZY_S3_BUCKET, { method: 'PUT' })).ok
            );
            await Promise.all([
                verifyDestination(sourceDb, store.namespace),
                verifyDestination(sourceDb, store.namespace)
            ]);
            await assert.rejects(verifyDestination(sourceDb, undefined), /destination/);
            await assert.rejects(
                verifyDestination(sourceDb, store.namespace + '-other'),
                /destination/
            );
            const release = new ObjectId();
            await sourceDb.collection('config').insertOne({
                key: 'storage.s3',
                encrypted: true,
                secret: encryptValue(env, 'test')
            });
            await sourceDb.collection('releases').createIndex({ revision: 1 }, { unique: true });
            await sourceDb
                .collection('releases')
                .insertOne({ _id: release, revision: 1, object: assetKey('test.mp4') });
            await sourceDb
                .collection('workspacePartitions')
                .insertOne({ release, bytes: Buffer.from('checkpoint') });
            await store.put('workspaces/demo/objects/example', new Blob(['release']));
            const verifyProject = await archiveProject(sourceDb, store);
            const hash = await backup(sourceDb, env, path);
            await sourceDb
                .collection('releases')
                .updateOne({ _id: release }, { $set: { revision: 2 } });
            await assert.rejects(restore(targetDb, dest, path, 'invalid'), /checksum/);
            await assert.rejects(
                restore(targetDb, { ...dest, SERVER_CONFIG_ENCRYPTION_KEY: 'wrong' }, path, hash)
            );
            await restore(targetDb, dest, path, hash);
            await verifyDestination(targetDb, createObjectStore(dest)!.namespace, false);
            await assert.rejects(
                verifyDestination(targetDb, store.namespace, false),
                /destination/
            );
            assert.equal(
                (await targetDb.collection('releases').findOne({ _id: release }))?.revision,
                1
            );
            assert.ok(await targetDb.collection('releases').indexExists('revision_1'));
            assert.equal(
                (
                    await targetDb.collection('workspacePartitions').findOne({ release })
                )?.bytes.buffer.toString(),
                'checkpoint'
            );
            const saved = await targetDb.collection('config').findOne({ key: 'storage.s3' });
            assert.equal(
                (decryptValue(saved!.secret, 'test') as typeof env).VIZZY_S3_BUCKET,
                dest.VIZZY_S3_BUCKET
            );
            assert.ok(
                Buffer.from(
                    await (await createObjectStore(dest)!.read(assetKey('test.mp4'))).arrayBuffer()
                ).equals(data)
            );
            await verifyProject(targetDb, createObjectStore(dest)!);
            await assert.rejects(restore(targetDb, dest, path, hash), /empty targets/);
            console.log(
                'PASS offline database and S3 archive, encrypted configuration, indexes and target isolation'
            );
        } finally {
            await sourceDb.dropDatabase();
            await targetDb.dropDatabase();
            await client.close();
        }
    }
    if (process.argv.includes('--archive-only')) {
        if (!process.env.VIZZY_TEST_MONGO) throw Error('Set VIZZY_TEST_MONGO');
        execFileSync(
            process.execPath,
            [
                '--no-env-file',
                '--conditions=production',
                join(import.meta.dir, 'test-retirement.ts')
            ],
            { env: { ...process.env, ...env }, stdio: 'inherit' }
        );
        break fixture;
    }
    assert.equal(await other.size('test.mp4'), data.length);
    assert.equal(await other.size('missing.mp4'), null);
    const range = { start: 4194280, end: 4194320 };
    const read = async () =>
        Buffer.from(await new Response(await other.stream('test.mp4', range)).arrayBuffer());
    assert.deepEqual(await read(), data.subarray(range.start, range.end + 1));
    console.log('Cross-gateway size, missing file and range spanning chunks passed');
    const totals = [];
    for (const n of [1, 2, 3]) {
        const dir = join(root, 'v' + n);
        let total = 0;
        for (const file of await readdir(dir))
            if (file.endsWith('.dat')) total += (await stat(join(dir, file))).size;
        totals.push(total);
    }
    assert.ok(totals.reduce((a, b) => a + b, 0) >= 2 * data.length);
    const tiles: Buffer[] = [];
    for (const name of ['even', 'odd']) {
        const content = await sharp(randomBytes(256 * 256 * 3), {
            raw: { width: 256, height: 256, channels: 3 }
        })
            .resize(512)
            .webp({ quality: 70 })
            .toBuffer();
        tiles.push(content);
        await writeFile(join(root, name + '.webp'), content);
    }
    const build = await Bun.build({
        entrypoints: [join(import.meta.dir, 'seaweed-fixture.ts')],
        target: 'node',
        format: 'esm',
        outdir: root,
        naming: 'fixture.mjs'
    });
    if (!build.success) throw new AggregateError(build.logs, 'Could not build tile fixture');
    const node = spawn(nodePath, ['fixture.mjs', 'test.mbtiles'], {
        windowsHide: true,
        cwd: root,
        env: { ...process.env, ...env },
        stdio: 'inherit'
    });
    children.push(node);
    assert.equal((await once(node, 'exit'))[0], 0);
    children.pop();
    assert.equal(await other.size('node.webp'), tiles[0].length);
    console.log(
        'Node published 768 XYZ keys. WebP sizes',
        tiles.map((t) => t.length)
    );
    let cache = createTileCache();
    async function burst(label: string, unique: number, expected: number) {
        let reads = 0,
            active = 0,
            peak = 0;
        const start = performance.now();
        const durations = await Promise.all(
            Array.from({ length: 768 }, async (_, n) => {
                const index = n % unique;
                const y = Math.floor(index / 32);
                const key = tileKey({ sourceId: 'wall', z: 5, x: index % 32, y });
                const bytes = await cache(key, async () => {
                    reads++;
                    peak = Math.max(peak, ++active);
                    try {
                        const signal = AbortSignal.timeout(10000);
                        return await readImageTile(
                            await store.read(key, undefined, signal),
                            signal
                        );
                    } finally {
                        active--;
                    }
                });
                assert.ok(tiles[y % 2].equals(bytes));
                return Math.round(performance.now() - start);
            })
        );
        durations.sort((a, b) => a - b);
        console.log(label, {
            reads,
            peak,
            p50: durations[383],
            p95: durations[729],
            max: durations[767]
        });
        assert.equal(reads, expected);
        assert.ok(peak <= 32);
    }
    await burst('overlapping cold', 96, 96);
    await burst('overlapping warm', 96, 0);
    cache = createTileCache();
    await burst('distinct cold', 768, 768);
    await burst('all warm', 768, 0);
    if (process.env.VIZZY_TEST_MONGO) {
        await smokeWorkspace(store);
        const uri = new URL(process.env.VIZZY_TEST_MONGO);
        const name = 'vizzy_test_' + randomUUID().replaceAll('-', '');
        uri.pathname = '/' + name;
        const client = await MongoClient.connect(uri.href, { serverSelectionTimeoutMS: 4000 });
        const testDb = client.db(name);
        const origin = 'http://127.0.0.1:29336';
        const auth = randomUUID();
        function gateway(port: number) {
            const origin = 'http://127.0.0.1:' + port;
            return spawn(
                process.execPath,
                ['--no-env-file', join(import.meta.dir, '../.output/server/index.mjs')],
                {
                    windowsHide: true,
                    cwd: root,
                    stdio: ['ignore', 'ignore', 'inherit'],
                    env: {
                        ...process.env,
                        ...env,
                        APP_DATA_DIR: join(root, 'gateway' + port),
                        ASSET_DIR: '',
                        UPLOAD_DIR: '',
                        TMP_DIR: '',
                        HOST: '127.0.0.1',
                        PORT: String(port),
                        SERVER_AUTH_SECRET: auth,
                        VIZZY_CLUSTER_SECRET: auth,
                        SERVER_CONFIG_ENCRYPTION_KEY: auth,
                        SERVER_DATABASE_URL: uri.href,
                        BOOT_NETWORK_CHECK_ENABLED: 'false',
                        VIZZY_CLUSTER_HOST: '127.0.0.1',
                        VIZZY_CLUSTER_BIND: '127.0.0.1',
                        VITE_BASE_URL: origin
                    }
                }
            );
        }
        const web = gateway(29336);
        children.push(web);
        try {
            await wait(async () => (await fetch(origin + '/')).ok);
            const id = new ObjectId();
            const projectId = new ObjectId().toHexString();
            const assets = testDb.collection('assets');
            await assets.insertOne({
                _id: id,
                _version: 1,
                projectId,
                public: true,
                url: 'test.mp4',
                deepZoom: {
                    status: 'ready',
                    schemaVersion: 1,
                    width: 16384,
                    height: 12288,
                    tiles: { sourceId: 'wall', maxZoom: 5, tileSize: 512, format: 'webp' }
                }
            });
            const queue = spawn(
                nodePath,
                [join(import.meta.dir, '../.output/image-worker/queue.mjs')],
                {
                    windowsHide: true,
                    cwd: root,
                    stdio: ['ignore', 'ignore', 'inherit'],
                    env: {
                        ...process.env,
                        ...env,
                        APP_DATA_DIR: join(root, 'worker'),
                        TMP: root,
                        TEMP: root,
                        TMPDIR: root,
                        ASSET_DIR: '',
                        IMAGE_DEEP_ZOOM_NODE_ID: 'shared',
                        IMAGE_TILE_WORKER_NODE: '',
                        IMAGE_TILE_WORKER_PATH: '',
                        SERVER_DATABASE_URL: uri.href
                    }
                }
            );
            children.push(queue);
            try {
                const sourceId = 'img_test_v1',
                    asset = new ObjectId(),
                    assetId = asset.toHexString();
                const png = await sharp(tiles[0]).resize(1200, 800).png().toBuffer();
                await store.put('assets/worker.png', new Blob([png], { type: 'image/png' }));
                await assets.insertOne({
                    _id: asset,
                    _version: 1,
                    projectId,
                    public: true,
                    url: 'worker.png',
                    deepZoomJobId: assetId,
                    deepZoom: { status: 'queued', schemaVersion: 1, width: 1200, height: 800 }
                });
                const jobs = testDb.collection('jobs');
                // The gateway has no local original. Queue the legacy hostname job
                // and verify adoption into the shared pool before acknowledging it.
                await store.put('assets/library.png', new Blob([png], { type: 'image/png' }));
                await assets.insertOne({
                    _version: 1,
                    projectId,
                    url: 'library.png',
                    public: true
                });
                const media = new ObjectId();
                await jobs.insertOne({
                    _id: media,
                    nodeId: 'retired-gateway',
                    type: 'process_image_asset',
                    status: 'queued',
                    attempts: 0,
                    maxAttempts: 1,
                    runAfter: new Date(),
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    payload: {
                        sourceFilename: 'library.png',
                        sourceExt: '.png',
                        uploadId: 'library'
                    }
                });
                await wait(async () =>
                    ['completed', 'failed'].includes((await jobs.findOne({ _id: media }))?.status)
                );
                const published = await jobs.findOne({ _id: media });
                assert.equal(published?.status, 'completed', published?.error);
                assert.ok(published?.nodeId.startsWith('media:'));
                assert.ok(await store.size('assets/library_1200.webp'));
                console.log('Shared media adoption and staged publication passed');
                await jobs.insertOne({
                    _id: asset,
                    nodeId: 'shared',
                    type: 'process_image_tiles',
                    status: 'queued',
                    attempts: 0,
                    maxAttempts: 1,
                    runAfter: new Date(),
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    payload: {
                        sourceId,
                        assetId,
                        sourceFilename: 'worker.png',
                        width: 1200,
                        height: 800,
                        maxPixels: 1000000
                    }
                });
                await wait(async () =>
                    ['completed', 'failed'].includes((await jobs.findOne({ _id: asset }))?.status)
                );
                const finished = await jobs.findOne({ _id: asset });
                assert.equal(finished?.status, 'completed', finished?.error);
                const response = await fetch(
                    origin + '/api/image-tiles/' + assetId + '/' + sourceId + '/0/0/0'
                );
                assert.equal(response.status, 200);
                assert.equal(
                    (await sharp(Buffer.from(await response.arrayBuffer())).metadata()).width,
                    512
                );
                console.log(
                    'Separate Node worker fetched an original, generated the pyramid and served its root through Vizzy'
                );
            } finally {
                await stop(queue);
                children.pop();
            }
            const part = await fetch(origin + '/api/assets/test.mp4', {
                headers: { Range: 'bytes=-128' }
            });
            assert.equal(part.status, 206);
            assert.ok(Buffer.from(await part.arrayBuffer()).equals(data.subarray(-128)));
            const path = origin + '/api/image-tiles/' + id + '/wall/5/';
            async function httpBurst(label: string, other?: string) {
                const start = performance.now();
                const retries = new Map<string, number>();
                const results = await Promise.allSettled(
                    Array.from({ length: 768 }, async (_, i) => {
                        const y = Math.floor(i / 32);
                        const gatewayPath = other && Math.floor(i / 12) % 2 === 0 ? other : path;
                        const url = gatewayPath + (i % 32) + '/' + y;
                        const signal = AbortSignal.timeout(30000);
                        const response =
                            process.env.VIZZY_TILE_RETRY === '1'
                                ? await visibleTile(url, signal, (reason) =>
                                      retries.set(reason, (retries.get(reason) ?? 0) + 1)
                                  )
                                : await fetch(url, { signal });
                        assert.equal(response.status, 200);
                        assert.ok(tiles[y % 2].equals(Buffer.from(await response.arrayBuffer())));
                        return Math.round(performance.now() - start);
                    })
                );
                if (retries.size)
                    console.log(label, 'first attempt errors', Object.fromEntries(retries));
                const failures = results.filter((result) => result.status === 'rejected');
                if (failures.length) {
                    const counts = new Map<string, number>();
                    for (const { reason } of failures) {
                        const code = String(reason?.code ?? reason?.message ?? reason);
                        counts.set(code, (counts.get(code) ?? 0) + 1);
                    }
                    console.error(label, {
                        failures: Object.fromEntries(counts),
                        total: results.length,
                        clientLimit: process.env.BUN_CONFIG_MAX_HTTP_REQUESTS ?? 'default',
                        gatewayExit: web.exitCode
                    });
                    throw failures[0].reason;
                }
                const elapsed = results
                    .filter((result) => result.status === 'fulfilled')
                    .map((result) => result.value);
                elapsed.sort((a, b) => a - b);
                console.log(label, { p50: elapsed[383], p95: elapsed[729], max: elapsed[767] });
            }
            // Warm an isolated key on gateway B, remove its fixture object and
            // check that gateway A can read the bytes using only the peer cache.
            const second = gateway(29337);
            children.push(second);
            const sharedKey = tileKey({ sourceId: 'wall', z: 5, x: 0, y: 0 });
            try {
                await wait(async () => (await fetch('http://127.0.0.1:29337/')).ok);
                await wait(
                    async () =>
                        (await testDb.collection('vizzyClusterMembers').countDocuments()) === 2
                );
                await Bun.sleep(4500);
                const peerUrl = path.replace('29336', '29337');
                for (const suffix of ['0/0', '1/0']) {
                    const warm = await fetch(peerUrl + suffix, {
                        headers: { 'x-vizzy-tile': 'prefetch' }
                    });
                    assert.equal(warm.status, 200);
                    await warm.arrayBuffer();
                }
                await Bun.sleep(200);
                await store.remove(sharedKey);
                assert.equal(await store.size(sharedKey), null);
                const fromPeer = await fetch(path + '0/0');
                assert.equal(fromPeer.status, 200);
                assert.ok(tiles[0].equals(Buffer.from(await fromPeer.arrayBuffer())));
                console.log('Gateway A served a prefetched tile held only by gateway B');
                await httpBurst('64 screens on two gateways, 766 cold + 2 warm', peerUrl);
                await httpBurst('64 screens on two warm gateways', peerUrl);
                await Bun.sleep(2500);
                const report = await run(
                    scenario.parse({
                        origins: [origin, new URL(peerUrl).origin],
                        walls: [{ name: 'stage', asset: id.toString(), source: 'wall', zoom: 5 }]
                    }),
                    testDb
                );
                console.log('Harness result', report.rounds[1].walls[0], report.gateways);
                assert.ok(report.ok);
                assert.equal(report.gateways?.length, 2);
                for (const row of report.gateways ?? []) {
                    assert.ok('delta' in row);
                    assert.equal(row.delta.reads, 768);
                    // Rectangular screens distribute keys differently from the linear warm-up.
                    const counts = row.delta;
                    assert.ok(counts.hits >= 384);
                    assert.equal(counts.hits + counts.peerHits + counts.originReads, 768);
                    assert.equal(counts.originErrors, 0);
                }
            } finally {
                await stop(second);
                children.pop();
                await store.put(
                    sharedKey,
                    new Blob([new Uint8Array(tiles[0])], { type: 'image/webp' })
                );
            }
            const fallback = await fetch(path + '1/0');
            assert.ok(tiles[0].equals(Buffer.from(await fallback.arrayBuffer())));
            console.log('Storage fallback after gateway B stopped passed');
            await httpBurst('One gateway after peer loss, 382 cold + 386 warm');
            for (let i = 1; i <= warmRounds; i++) await httpBurst('Vizzy HTTP warm ' + i);
            await assets.updateOne({ _id: id }, { $set: { public: false } });
            assert.equal((await fetch(path + '0/0')).status, 404);
            console.log('HTTP suffix range passed and the warm cache respected revoked access');
        } finally {
            await stop(web);
            children.pop();
            await testDb.dropDatabase();
            await client.close();
        }
    }
    const migration = await Bun.build({
        entrypoints: [join(import.meta.dir, 'migrate-storage.ts')],
        target: 'node',
        format: 'esm',
        outdir: root,
        naming: 'migrate.mjs'
    });
    if (!migration.success) throw new AggregateError(migration.logs, 'Could not build migration');
    await mkdir(join(root, 'legacy'));
    await writeFile(join(root, 'legacy', 'sample.png'), tiles[0]);
    for (const args of [[], ['--apply'], ['--apply']]) {
        const copy = spawn(nodePath, ['migrate.mjs', '--assets', 'legacy', ...args], {
            windowsHide: true,
            cwd: root,
            env: { ...process.env, ...env },
            stdio: 'inherit'
        });
        assert.equal((await once(copy, 'exit'))[0], 0);
        assert.equal(await store.size('assets/sample.png'), args.length ? tiles[0].length : null);
    }
    const topology = await (await fetch('http://' + master + '/dir/status')).json();
    assert.ok(
        topology.Topology.Layouts.some(
            (l: { replication: string; collection: string }) =>
                l.replication === '010' && l.collection === bucket
        )
    );
    const index = totals.indexOf(Math.max(...totals));
    await stop(volumes.get(29801 + index)!);
    console.log('Stopped a data-bearing volume server. Stored bytes per rack', totals);
    await wait(async () => (await read()).equals(data.subarray(range.start, range.end + 1)));
    const restored = Buffer.from(await new Response(await other.stream('test.mp4')).arrayBuffer());
    assert.ok(restored.equals(data));
    console.log('Exact range and full object survived volume loss');
} finally {
    for (const child of children.reverse()) await stop(child);
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
