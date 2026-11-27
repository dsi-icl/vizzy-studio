import { afterAll, expect, mock, test } from 'bun:test';

type Start = { promise: Promise<number | null>; resolve: (at: number | null) => void };

function deferredStart(): Start {
    let resolve!: Start['resolve'];
    const promise = new Promise<number | null>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

let activeSlideshows: unknown[] = [];
let bindCalls = 0;
const starts = new Map<string, Start>();

mock.module('@tanstack/react-start/server-only', () => ({}));
mock.module('~/lib/busState', () => ({
    broadcastToControllersByWallRaw: () => {},
    editorsByScope: new Map(),
    EMPTY_HYDRATE: { type: 'hydrate', layers: [] },
    hydrateWallNodes: () => {},
    notifyControllers: () => {},
    setSignageWallBlank: () => {},
    signageBlankWalls: new Set(),
    unbindWall: () => {},
    wallBindingSources: new Map(),
    wallBindings: new Map(),
    wallsByWallId: new Map()
}));
mock.module('~/server/bus/bus.binding', () => ({
    broadcastWallBindingToEditors: () => {},
    broadcastWallBindingToGalleries: () => {},
    performLiveBind: async (wallId: string) => {
        bindCalls++;
        return { ok: true, presentationStartAt: starts.get(wallId)?.promise };
    }
}));
mock.module('~/server/collections', () => ({
    dbCol: {
        signageSlideshows: {
            ensureIndexes: async () => {},
            findActive: async () => activeSlideshows
        },
        projects: {
            findById: async () => ({
                id: 'project',
                stages: [
                    {
                        id: 'stage',
                        publishedCommitId: 'commit',
                        layout: { columns: 1, rows: 1, screenWidth: 1920, screenHeight: 1080 }
                    }
                ]
            })
        },
        commits: {
            findById: async () => ({
                id: 'commit',
                projectId: 'project',
                stageId: 'stage',
                content: { slides: [{ id: 'slide' }] }
            })
        }
    }
}));

const { getSignageRuntimeStatus, reconcileSignageRuntimes } = await import('./signageRunner');

afterAll(() => mock.restore());

async function until(condition: () => boolean) {
    for (let attempt = 0; attempt < 20; attempt++) {
        if (condition()) return;
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
    throw new Error('Signage transition did not settle');
}

test('short signage slots start after the latest wall reveal', async () => {
    const first = deferredStart();
    const second = deferredStart();
    starts.set('wall-one', first);
    starts.set('wall-two', second);
    bindCalls = 0;
    const slideshow = {
        id: 'signage-reveal-test',
        enabled: true,
        layout: { columns: 1, rows: 1, screenWidth: 1920, screenHeight: 1080 },
        targetWallIds: ['wall-one', 'wall-two'],
        entries: [{ id: 'entry', projectId: 'project', slideId: 'slide', displayDurationMs: 100 }],
        defaultDisplayDurationMs: 100,
        defaultGapDurationMs: 0,
        gapMode: 'blank'
    };
    activeSlideshows = [slideshow];
    try {
        await reconcileSignageRuntimes();
        await until(() => bindCalls === 2);
        expect(getSignageRuntimeStatus(slideshow).nextTransitionAt).toBeNull();

        const firstReveal = Date.now() + 500;
        first.resolve(firstReveal);
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(getSignageRuntimeStatus(slideshow).nextTransitionAt).toBeNull();

        const lastReveal = Date.now() + 2_000;
        second.resolve(lastReveal);
        await until(() => getSignageRuntimeStatus(slideshow).nextTransitionAt !== null);
        expect(getSignageRuntimeStatus(slideshow).nextTransitionAt).toBe(lastReveal + 100);
    } finally {
        activeSlideshows = [];
        await reconcileSignageRuntimes();
        starts.clear();
    }
});
