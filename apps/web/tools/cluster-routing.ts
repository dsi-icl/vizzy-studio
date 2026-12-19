// Run with Bun against a disposable replica set. Clients below stand in for
// already authenticated CrossWS peers. The gateway mesh and MongoDB are real.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { DEFAULT_STAGE_LAYOUT } from '@repo/db/schema';
import type { Peer } from 'crossws';
import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.VIZZY_TEST_MONGO;
if (!uri) throw Error('Set VIZZY_TEST_MONGO to a test replica set URI');
const node = process.argv[2];
const wall = 'stage',
    other = 'other';
const projectId = 'aaaabbbbcccc111122223333',
    commitId = 'abcdefabcdefabcdefabcdef';
const config = {
    cx: 20,
    cy: 30,
    width: 100,
    height: 100,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 1,
    visible: true
};
const text = { type: 'text', numericId: 1, config, textHtml: 'first' };
const video = {
    type: 'video',
    numericId: 2,
    config,
    url: '/demo.mp4',
    duration: 30,
    loop: false,
    rvfcActive: false,
    playback: { status: 'paused', anchorServerTime: 0, anchorMediaTime: 0 }
};

interface Report {
    peers: number;
    revision: number;
    slide?: string;
    text?: string;
    moves: number;
    mediaTime?: number;
    screenTime?: number;
    screenText?: string;
    foreign: number;
    overlay: boolean;
    controllerSlide?: string;
    dirty?: boolean;
    error?: string;
    result?: boolean;
    grant?: boolean;
    collab?: string;
    written?: boolean;
    aware?: number;
}
async function gateway() {
    const { collections } = await import('../src/server/collections');
    const { busHooks } = await import('../src/server/bus/bus.replication');
    const { performLiveBind, releaseBinding, releaseIfVacant } =
        await import('../src/server/bus/bus.binding');
    const { relayScope } = await import('../src/server/bus/bus.relay');
    const { handlers } = await import('../src/server/bus/bus.handlers');
    const { startCluster } = await import('../src/server/cluster/runtime');
    const { claimCluster } = await import('../src/server/cluster/access');
    const { localWallPresence } = await import('../src/server/cluster/presence');
    const { wallRevisions } = await import('../src/lib/busState.state');
    const bus = await import('../src/lib/busState');
    // Force the same presentation to have different internal scope IDs.
    for (let i = 0; i < node.charCodeAt(0) - 97; i++) bus.internScope('dummy', 'c', String(i));
    const state: Report = { peers: 0, revision: 0, moves: 0, foreign: 0, overlay: false };
    const peer = (id: string, send: (raw: unknown) => void) => ({ id, send }) as unknown as Peer;
    const incoming = (raw: unknown) => {
        if (typeof raw === 'string') {
            const msg = JSON.parse(raw);
            if (msg.type === 'hydrate')
                state.screenText = msg.layers.find(
                    (l: { numericId: number }) => l.numericId === 1
                )?.textHtml;
            if (msg.type === 'upsert_layer' && msg.layer.numericId === 1)
                state.screenText = msg.layer.textHtml;
            if (msg.type === 'upsert_layer' && msg.layer.numericId === 8) state.overlay = true;
            return;
        }
        const bytes = Buffer.from(raw as ArrayBuffer);
        if (bytes[0] === 5) state.moves++;
        if (bytes[0] === 21) state.screenTime = bytes.readDoubleLE(6);
    };
    if (node !== 'a') {
        bus.registerPeer(peer('screen', incoming), {
            specimen: 'wall',
            wallId: wall,
            col: 0,
            row: 0
        });
        bus.registerPeer(
            peer('unrelated', () => state.foreign++),
            { specimen: 'wall', wallId: other, col: 0, row: 0 }
        );
    }
    if (node === 'b')
        bus.registerPeer(
            peer('controller', (raw) => {
                const msg = JSON.parse(String(raw));
                if (msg.type === 'wall_binding_status') state.controllerSlide = msg.slideId;
            }),
            { specimen: 'controller', wallId: wall }
        );

    const cluster = await startCluster({
        db: collections.cluster,
        node,
        secret: process.env.VIZZY_CLUSTER_SECRET!,
        host: '127.0.0.1',
        advertise: '127.0.0.1',
        port: 0,
        interval: 300,
        bus: busHooks,
        walls: () => localWallPresence(bus.wallsByWallId, bus.controllersByWallId),
        changed: () => {}
    });
    claimCluster(() => cluster.stop()).slot.current = cluster;

    const Y = await import('yjs');
    const { SharedDoc, MongoYDocPersistence } = await import('../src/server/yjs/yjs.doc');
    const { attachYjs } = await import('../src/server/yjs/replication');
    const persistence = new MongoYDocPersistence();
    const shared = new SharedDoc(
        [projectId, commitId, 'first', 1].join('_'),
        { projectId, commitId, slideId: 'first', layerId: 1 },
        { onDocUpdate() {}, async flushDoc() {} }
    );
    const field = shared.getText('test');
    const manager = new Y.UndoManager(field, { trackedOrigins: new Set([node]) });
    async function command(action: string) {
        if (action === 'seed') {
            const candidate = new Y.Doc();
            candidate.getText('test').insert(0, '1');
            await persistence.seed(shared, candidate);
            candidate.destroy();
            attachYjs(shared);
            shared.awareness.setLocalState({ node });
        }
        if (action === 'aware') shared.awareness.setLocalState({ node, ready: true });
        if (action === 'insert') shared.transact(() => field.insert(field.length, node), node);
        if (action === 'undo') manager.undo();
        if (action === 'redo') manager.redo();
        if (action === 'save') {
            await persistence.writeState(shared.name, shared);
            state.written = true;
        }
        if (action === 'reload') await persistence.bindState(shared.name, shared);
        const id = bus.wallBindings.get(wall);
        const entry = bus.peers.get(node === 'a' ? 'editor' : 'controller');
        const invoke = (data: { type: string; [k: string]: unknown }) =>
            handlers.get(data.type)!({
                entry: entry!,
                scopeId: id ?? null,
                data,
                rawText: JSON.stringify(data)
            });
        if (action === 'bind') {
            state.result = (await performLiveBind(wall, projectId, commitId, 'first', 'live')).ok;
            bus.registerPeer(
                peer('editor', () => {}),
                {
                    specimen: 'editor',
                    scope: {
                        projectId,
                        commitId,
                        slideId: 'first',
                        scopeId: bus.wallBindings.get(wall)!
                    }
                }
            );
        }
        if (action === 'edit') {
            invoke({
                type: 'upsert_layer',
                origin: 'editor:test',
                layer: { ...text, textHtml: 'updated' }
            });
            const frame = new ArrayBuffer(33);
            new Uint8Array(frame).set([5, 1, 0, 1, 0]);
            relayScope(id!, frame);
        }
        if (action === 'controls') {
            invoke({ type: 'video_seek', numericId: 2, mediaTime: 12 });
            invoke({
                type: 'upsert_layer',
                origin: 'controller:add_line_layer',
                layer: {
                    type: 'line',
                    numericId: 8,
                    config,
                    line: [0, 0, 10, 10],
                    strokeColor: '#ffffff',
                    strokeWidth: 2,
                    strokeDash: []
                }
            });
        }
        if (action === 'grant') {
            const { createPortalToken } = await import('../src/lib/portalTokens');
            process.send?.((await createPortalToken(wall, id!)).token);
        }
        if (action.startsWith('viz_ctrl_')) {
            const { validatePortalToken } = await import('../src/lib/portalTokens');
            const grant = await validatePortalToken(action);
            state.grant = !!grant && grant.scopeId === id;
        }
        if (action === 'vacated') releaseIfVacant(wall, 1);
        if (action === 'next')
            invoke({
                type: 'bind_wall',
                requestId: 'next',
                wallId: wall,
                projectId,
                commitId,
                slideId: 'second'
            });
        if (action === 'stale') {
            state.result = await releaseBinding(wall, 1);
            cluster.relay({
                kind: 'scene',
                targets: [[wall, 1]],
                projectId,
                commitId,
                slideId: 'second',
                payload: JSON.stringify({
                    type: 'upsert_layer',
                    origin: 'editor:test',
                    layer: text
                })
            });
        }
        if (action === 'race')
            state.result = (
                await performLiveBind(
                    wall,
                    projectId,
                    commitId,
                    node === 'b' ? 'first' : 'second',
                    'live',
                    false,
                    3
                )
            ).ok;
        if (action === 'unbind') await releaseBinding(wall, 2);
    }
    process.on(
        'message',
        (action: string) => void command(action).catch((e) => (state.error = String(e)))
    );
    process.on('disconnect', () => process.exit(0));
    setInterval(() => {
        const scope = bus.scopedState.get(bus.wallBindings.get(wall) ?? -1);
        const layer = scope?.layers.get(1);
        const media = scope?.layers.get(2);
        process.send?.({
            ...state,
            collab: field.toJSON(),
            aware: shared.awareness.getStates().size,
            revision: wallRevisions.get(wall) ?? 0,
            peers: cluster.remotePresence()?.length ?? 0,
            slide: scope?.slideId,
            dirty: scope?.dirty,
            text: layer?.type === 'text' ? layer.textHtml : undefined,
            mediaTime: media?.type === 'video' ? media.playback.anchorMediaTime : undefined
        });
    }, 80);
}

async function parent() {
    const name = 'vizzy_test_' + randomUUID().replaceAll('-', '');
    const url = new URL(uri!);
    url.pathname = '/' + name;
    const client = await MongoClient.connect(url.href, { serverSelectionTimeoutMS: 4000 });
    const testDb = client.db(name);
    const secret = randomUUID();
    let token = '';
    const reports = new Map<string, Report>();
    function spawn(label: string) {
        return Bun.spawn([process.execPath, '--conditions=production', import.meta.path, label], {
            env: {
                ...process.env,
                SERVER_AUTH_SECRET: secret,
                SERVER_CONFIG_ENCRYPTION_KEY: secret,
                SERVER_DATABASE_URL: url.href,
                VIZZY_CLUSTER_SECRET: secret
            },
            ipc(message: Report | string) {
                if (typeof message === 'string') {
                    token = message;
                    return;
                }
                reports.set(label, message);
            }
        });
    }
    const nodes = new Map<string, ReturnType<typeof spawn>>();
    async function wait(check: (s: Report, n: string) => boolean) {
        const deadline = Date.now() + 20000;
        while (reports.size !== nodes.size || ![...reports].every(([n, s]) => check(s, n))) {
            if (Date.now() > deadline || [...reports.values()].some((s) => s.error))
                throw Error('Unexpected cluster state: ' + JSON.stringify([...reports]));
            await Bun.sleep(100);
        }
    }
    try {
        await testDb.collection('projects').insertOne({
            _id: new ObjectId(projectId),
            _version: 2,
            stages: [{ id: 'main', layout: DEFAULT_STAGE_LAYOUT }]
        });
        await testDb.collection('commits').insertOne({
            _id: new ObjectId(commitId),
            _version: 3,
            isMutableHead: true,
            projectId,
            stageId: 'main',
            content: {
                slides: ['first', 'second'].map((id, order) => ({
                    id,
                    order,
                    name: id,
                    layers: [{ ...text, textHtml: id }, video]
                }))
            }
        });
        await testDb.collection('walls').insertOne({ wallId: wall, _version: 2, name: wall });
        for (const label of ['a', 'b', 'c']) nodes.set(label, spawn(label));
        await wait((s) => s.peers === 2);
        for (const label of ['a', 'b']) nodes.get(label)!.send('seed');
        await wait((s, n) => n === 'c' || s.collab === '1');
        for (const label of ['a', 'b']) nodes.get(label)!.send('aware');
        await wait((s, n) => n === 'c' || s.aware === 2);
        for (const label of ['a', 'b']) nodes.get(label)!.send('insert');
        await wait((s, n) => n === 'c' || s.collab?.split('').sort().join('') === '1ab');
        const merged = reports.get('a')!.collab;
        assert.equal(reports.get('b')!.collab, merged);
        nodes.get('a')!.send('undo');
        await wait((s, n) => n === 'c' || s.collab === '1b');
        nodes.get('a')!.send('redo');
        await wait((s, n) => n === 'c' || s.collab === merged);
        for (const label of ['a', 'b']) nodes.get(label)!.send('save');
        await wait((s, n) => n === 'c' || !!s.written);
        nodes.get('c')!.send('reload');
        await wait((s) => s.collab === merged);
        console.log(
            'Yjs seed, concurrent edits, origin-scoped undo/redo and snapshot reload converged'
        );
        nodes.get('a')!.send('bind');
        await wait(
            (s, n) =>
                s.slide === 'first' &&
                s.revision === 1 &&
                (n !== 'b' || s.controllerSlide === 'first')
        );
        nodes.get('a')!.send('grant');
        await wait(() => !!token);
        nodes.get('b')!.send(token);
        await wait((s, n) => n !== 'b' || s.grant === true);
        nodes.get('a')!.send('edit');
        await wait(
            (s, n) =>
                s.text === 'updated' &&
                (n === 'a' || (s.screenText === 'updated' && s.moves === 1 && !s.dirty))
        );
        console.log('Editor updates and binary motion reached both remote wall clients');
        nodes.get('b')!.send('controls');
        await wait(
            (s, n) => s.mediaTime === 12 && (n === 'a' || (s.screenTime === 12 && s.overlay))
        );
        console.log('Controller seek and drawing reached local and remote screens');
        const screen = nodes.get('c')!;
        screen.kill(9);
        await screen.exited;
        reports.delete('c');
        nodes.set('c', spawn('c'));
        await wait(
            (s, n) =>
                s.peers === 2 && (n !== 'c' || (s.screenText === 'updated' && s.mediaTime === 12))
        );
        console.log(
            'Restarted screen gateway recovered unsaved text and playback from the active editor'
        );
        await Bun.sleep(700);
        nodes.get('c')!.send('vacated');
        await Bun.sleep(500);
        assert.equal(
            (await testDb.collection('walls').findOne({ wallId: wall }))?.bindingRevision,
            1
        );
        nodes.get('b')!.send('next');
        await wait(
            (s, n) =>
                s.revision === 2 && s.slide === 'second' && (n === 'a' || s.screenText === 'second')
        );
        nodes.get('b')!.send(token);
        await wait((s, n) => n !== 'b' || s.grant === false);
        console.log('Portal grant worked on another gateway and expired on slide change');
        nodes.get('a')!.send('stale');
        await wait((s, n) => n !== 'a' || s.result === false);
        await Bun.sleep(500);
        for (const s of reports.values()) {
            assert.equal(s.text, 'second');
            assert.equal(s.foreign, 0);
        }
        console.log(
            'Remote presence protected the wall, delayed cleanup and stale events were rejected'
        );
        const victim = nodes.get('a')!;
        victim.kill(9);
        await victim.exited;
        reports.delete('a');
        nodes.set('a', spawn('a'));
        await wait((s) => s.revision === 2 && s.slide === 'second' && s.peers === 2);
        nodes.get('c')!.send('unbind');
        await wait(
            (s, n) => s.revision === 3 && !s.slide && (n === 'a' || !s.screenText) && !s.foreign
        );
        console.log(
            'Restart restored the latest binding and all gateways unbound without touching the other wall'
        );
        nodes.get('b')!.send('race');
        nodes.get('c')!.send('race');
        await wait(
            (s, n) => s.revision === 4 && !!s.slide && (n === 'a' || s.result !== undefined)
        );
        assert.equal(new Set([...reports.values()].map((s) => s.slide)).size, 1);
        assert.notEqual(reports.get('b')!.result, reports.get('c')!.result);
        console.log('Only one concurrent launch won and all gateways agreed');
    } finally {
        for (const worker of nodes.values()) worker.kill(9);
        await Promise.all([...nodes.values()].map((w) => w.exited));
        await testDb.dropDatabase();
        await client.close();
    }
}
if (node) await gateway();
else await parent();
