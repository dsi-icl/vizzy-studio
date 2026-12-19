import { afterAll, beforeAll, expect, test } from 'bun:test';

import { ObjectId } from 'mongodb';

// A binding outlives the gateway that made it: MongoDB holds it, not memory. Against a real
// database (VIZZY_TEST_MONGO), like the other database tests.
const uri = process.env.VIZZY_TEST_MONGO;
// The bus binds to the database when it is first imported. In a run of the whole suite another
// file has imported it without one, so these tests run in their own process, where they are first.
const isolated = process.env.VIZZY_RESTART_BINDING_PROCESS === '1';
const run = test.skipIf(!uri || !isolated);
test.skipIf(!uri || isolated)(
    'bindings after a restart (in their own process)',
    () => {
        const child = Bun.spawnSync(
            [process.execPath, 'test', '--conditions=production', import.meta.path],
            { env: { ...process.env, VIZZY_RESTART_BINDING_PROCESS: '1' }, stderr: 'pipe' }
        );
        const report = child.stderr.toString();
        expect(report).toMatch(/ [1-9]\d* pass/);
        expect(report).toContain(' 0 fail');
        expect(child.exitCode).toBe(0);
    },
    120_000
);

const projectId = new ObjectId();
const commitId = new ObjectId();
const layout = { columns: 2, rows: 1, screenWidth: 1920, screenHeight: 1080 };

let modules: {
    binding: typeof import('./bus.binding');
    state: typeof import('~/lib/busState.state');
    collections: typeof import('~/server/collections');
    db: (typeof import('@repo/db'))['db'];
};

/** What a restart does to this gateway: nothing about the wall survives in memory. */
function restartGateway(wallId: string) {
    const { state } = modules;
    state.wallBindings.delete(wallId);
    state.wallBindingSources.delete(wallId);
    state.wallRevisions.delete(wallId);
}

beforeAll(async () => {
    if (!uri || !isolated) return;
    const url = new URL(uri);
    url.pathname = '/restart_binding_' + crypto.randomUUID().replaceAll('-', '');
    process.env.SERVER_DATABASE_URL = url.toString();
    modules = {
        binding: await import('./bus.binding'),
        state: await import('~/lib/busState.state'),
        collections: await import('~/server/collections'),
        db: (await import('@repo/db')).db
    };
    const { db } = modules;
    const now = new Date();
    // oxlint-disable-next-line repo/no-direct-db-collection -- Fixtures in the disposable database.
    await db.collection('projects').insertOne({
        _id: projectId,
        name: 'Restart',
        visibility: 'public',
        collaborators: [],
        defaultStageId: 'main',
        stages: [
            {
                id: 'main',
                name: 'Main',
                order: 0,
                layout,
                headCommitId: commitId,
                publishedCommitId: commitId
            }
        ],
        createdBy: 'owner@example.test',
        createdAt: now,
        updatedAt: now,
        _version: 2
    });
    // oxlint-disable-next-line repo/no-direct-db-collection -- Fixtures in the disposable database.
    await db.collection('commits').insertOne({
        _id: commitId,
        projectId,
        stageId: 'main',
        parentId: null,
        message: 'head',
        content: { slides: [{ id: 'one', order: 0, name: 'One', layers: [] }] },
        isAutoSave: false,
        isMutableHead: true,
        createdAt: now,
        _version: 3
    });
});

afterAll(async () => {
    if (!uri || !isolated) return;
    await modules.db.dropDatabase();
});

async function wall(wallId: string) {
    await modules.db.collection('walls').insertOne({
        wallId,
        name: wallId,
        allowLivePreview: true,
        layoutTemplate: layout,
        createdAt: new Date(),
        updatedAt: new Date(),
        _version: 2
    });
}

const stored = (wallId: string) => modules.collections.dbCol.walls.findByWallId(wallId);

run('a Gallery ends a presentation bound before the gateway restarted', async () => {
    const { binding, state } = modules;
    const wallId = 'restart-gallery';
    await wall(wallId);
    const bound = await binding.performLiveBind(
        wallId,
        projectId.toHexString(),
        commitId.toHexString(),
        'one',
        'gallery'
    );
    expect(bound.ok).toBe(true);
    expect((await stored(wallId))?.boundSource).toBe('gallery');

    restartGateway(wallId);
    expect(await binding.releaseWallBinding(wallId)).toBe(true);
    expect(await stored(wallId)).toMatchObject({ boundSource: null, boundProjectId: null });
    expect(state.wallBindings.has(wallId)).toBe(false);

    // Memory ahead of the database (a gateway that outlived its history) does not stick either.
    expect(
        (
            await binding.performLiveBind(
                wallId,
                projectId.toHexString(),
                commitId.toHexString(),
                'one',
                'gallery'
            )
        ).ok
    ).toBe(true);
    state.wallRevisions.set(wallId, 99);
    expect(await binding.releaseWallBinding(wallId)).toBe(true);
    expect((await stored(wallId))?.boundSource).toBeNull();
});

run(
    'a live session whose editors left before the restart is released after the grace',
    async () => {
        const { binding, collections } = modules;
        const wallId = 'restart-live';
        await wall(wallId);
        // Bound by the previous process; its editors are gone and so is its release timer.
        expect(
            await collections.dbCol.walls.changeBinding(wallId, 0, {
                projectId: projectId.toHexString(),
                commitId: commitId.toHexString(),
                slideId: 'one',
                source: 'live',
                boundByEmail: 'editor@example.test'
            })
        ).toBe(true);
        restartGateway(wallId);

        await binding.loadWallBindings();
        expect((await stored(wallId))?.boundSource).toBe('live');
        await Bun.sleep(binding.LIVE_VACANCY_GRACE_MS + 1_000);
        expect((await stored(wallId))?.boundSource).toBeNull();
    },
    15_000
);

run(
    'a vacated live session waits for unknown peer presence, then is released',
    async () => {
        const { binding, collections } = modules;
        const { clusterSlot } = await import('~/server/cluster/access');
        const { processSlots } = await import('~/server/processSlot');
        const wallId = 'vacancy-unknown';
        await wall(wallId);
        expect(
            await collections.dbCol.walls.changeBinding(wallId, 0, {
                projectId: projectId.toHexString(),
                commitId: commitId.toHexString(),
                slideId: 'one',
                source: 'live',
                boundByEmail: 'editor@example.test'
            })
        ).toBe(true);
        let presence: { walls: []; editors: string[]; galleries: string[] }[] | null = null;
        processSlots[clusterSlot] = {
            current: {
                remotePresence: () => presence,
                wallReports: () => ({ reports: [], complete: presence !== null }),
                relay: () => undefined
            } as never,
            stop: async () => {}
        };
        try {
            await binding.refreshBinding(wallId);
            const revision = modules.state.wallRevisions.get(wallId)!;
            // A peer has not reported: nothing is released.
            binding.releaseIfVacant(wallId, revision);
            await Bun.sleep(binding.vacancyRetryDelay(0) + 300);
            expect((await stored(wallId))?.boundSource).toBe('live');
            // The peer reports no editor of the session: the retry releases it.
            presence = [{ walls: [], editors: [], galleries: [] }];
            await Bun.sleep(binding.vacancyRetryDelay(1) + 500);
            expect((await stored(wallId))?.boundSource).toBeNull();
        } finally {
            delete processSlots[clusterSlot];
        }
    },
    15_000
);

// #18 b: the queue survives a restart, the request held in memory does not.
run('an operator answering a request its gateway lost is told it has ended', async () => {
    const { binding, collections } = modules;
    const { decideSignageTakeover, TAKEOVER_ENDED_MESSAGE } = await import('~/server/signage');
    const takeover = await import('./bus.takeover');
    process.__SIGNAGE_TAKEOVER_DECIDED__ = binding.decideOperatorTakeover;
    const operator = { id: 'op', email: 'operator@example.test', role: 'operator' } as never;
    const wallId = 'takeover-restart';
    await wall(wallId);
    const request = (requestId: string, gateway: string) =>
        collections.dbCol.walls.openTakeoverRequest(wallId, {
            requestId,
            requesterEmail: 'editor@example.test',
            requesterName: 'Editor',
            projectId: projectId.toHexString(),
            commitId: commitId.toHexString(),
            slideId: 'one',
            loopName: null,
            requestedAt: Date.now(),
            expiresAt: Date.now() + 60_000,
            gateway
        });
    try {
        // Opened before this gateway restarted: no gateway holds it any more.
        await request('lost', 'previous-boot');
        await expect(
            decideSignageTakeover(operator, { wallId, requestId: 'lost', allow: true })
        ).rejects.toThrow(TAKEOVER_ENDED_MESSAGE);
        expect(await collections.dbCol.walls.listTakeoverRequests(Date.now())).toEqual([]);

        // Held here: the answer lands.
        takeover.askOperators(
            'requester',
            {
                requestId: 'held',
                wallId,
                projectId: projectId.toHexString(),
                commitId: commitId.toHexString(),
                slideId: 'one',
                revision: 0,
                source: 'live'
            },
            () => undefined
        );
        await request('held', takeover.gatewayBoot());
        expect(
            await decideSignageTakeover(operator, { wallId, requestId: 'held', allow: false })
        ).toEqual({ ok: true });
        expect(takeover.pendingBindOverrides.has('held')).toBe(false);
    } finally {
        delete process.__SIGNAGE_TAKEOVER_DECIDED__;
    }
});

// #18: every binding read goes through the database; a Gallery joining after a restart is one.
run('a Gallery joining after a restart sees the presentation still on its wall', async () => {
    const { binding } = modules;
    const wallId = 'restart-snapshot';
    await wall(wallId);
    expect(
        (
            await binding.performLiveBind(
                wallId,
                projectId.toHexString(),
                commitId.toHexString(),
                'one',
                'gallery'
            )
        ).ok
    ).toBe(true);
    restartGateway(wallId);
    const sent: { type: string; walls?: { wallId: string; bound: boolean }[] }[] = [];
    const peer = { id: 'joining', send: (raw: string) => sent.push(JSON.parse(raw)) };
    await binding.sendGalleryStateSnapshot(peer as never, wallId);
    const state = sent.find((m) => m.type === 'gallery_state');
    expect(state?.walls).toContainEqual(expect.objectContaining({ wallId, bound: true }));
});

// Decisions 12 and 37: the wall's format is open to every Gallery on it, a signed-out visitor's
// included, so the feed shows only projects made for this wall. Binding stays gated.
run('a signed-out Gallery hears its wall’s format', async () => {
    const { binding } = modules;
    const wallId = 'format-for-visitors';
    await wall(wallId);
    const sent: { type: string; layout?: unknown }[] = [];
    const peer = { id: 'visitor', send: (raw: string) => sent.push(JSON.parse(raw)) };
    await binding.sendGalleryStateSnapshot(peer as never, wallId);
    expect(sent.find((m) => m.type === 'gallery_state')?.layout).toEqual(layout);
});

run('a held flag stays with its binding and clears when the binding changes', async () => {
    const { collections } = modules;
    const walls = collections.dbCol.walls;
    const wallId = 'held-flag';
    await wall(wallId);
    const bind = (revision: number) =>
        walls.changeBinding(wallId, revision, {
            projectId: projectId.toHexString(),
            commitId: commitId.toHexString(),
            slideId: 'one',
            source: 'live'
        });
    expect(await bind(0)).toBe(true);
    // An older binding's check cannot flag the current one.
    await walls.markPresenceUnknown(wallId, 0, 5);
    expect((await walls.findByWallId(wallId))?.presenceUnknownSince ?? null).toBeNull();
    await walls.markPresenceUnknown(wallId, 1, 5);
    expect((await walls.findByWallId(wallId))?.presenceUnknownSince).toBe(5);
    await walls.clearPresenceUnknown(wallId, 1);
    expect((await walls.findByWallId(wallId))?.presenceUnknownSince).toBeNull();
    await walls.markPresenceUnknown(wallId, 1, 6);
    expect(await walls.changeBinding(wallId, 1, null)).toBe(true);
    expect((await walls.findByWallId(wallId))?.presenceUnknownSince).toBeNull();
});
