import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { CommitsCollection } from '@repo/db/collections';
import { DEFAULT_STAGE_LAYOUT } from '@repo/db/schema';
import { BSON, ObjectId, type Db, type Document } from 'mongodb';

import { collectionsStub } from '../../tests/unit/serverStubs';
import { markScopeDirty } from './scopePersistence';
import type { Layer, ScopeState } from './types';

// Exercise the real commit collection against an in-memory MongoDB boundary.
// BSON round trips keep reads/writes independent, just as they are in the DB.
const documents = new Map<string, Document>();
const clone = (document: Document) => BSON.deserialize(BSON.serialize(document));
const raw = {
    async findOne(filter: { _id: ObjectId }) {
        const document = documents.get(filter._id.toHexString());
        return document ? clone(document) : null;
    },
    async insertOne(document: Document) {
        documents.set(document._id.toHexString(), clone(document));
        return { insertedId: document._id };
    },
    async updateOne(filter: { _id: ObjectId }, update: { $set: Document }) {
        const document = documents.get(filter._id.toHexString());
        if (!document) return { matchedCount: 0 };
        for (const [path, value] of Object.entries(clone(update.$set))) {
            const keys = path.split('.');
            let target = document;
            for (const key of keys.slice(0, -1)) target = target[key];
            target[keys[keys.length - 1]] = value;
        }
        return { matchedCount: 1 };
    },
    async findOneAndUpdate(filter: { _id: ObjectId }, update: { $set: Document }) {
        await this.updateOne(filter, update);
        return this.findOne(filter);
    }
};
const commits = new CommitsCollection({
    collection: () => raw,
    client: {
        withSession: (run: (session: unknown) => unknown) =>
            run({ withTransaction: (work: () => unknown) => work() })
    }
} as unknown as Db);
mock.module('~/server/collections', () => collectionsStub({ dbCol: { commits } }));

const { saveScope, seedScopeFromDb } = await import('./busState.persistence');
const { scopedState } = await import('./busState.state');

const SCOPE_ID = 9001;
const PROJECT_ID = new ObjectId().toHexString();
const MAP: Extract<Layer, { type: 'map' }> = {
    numericId: 3,
    type: 'map',
    config: {
        cx: 640,
        cy: 360,
        width: 800,
        height: 450,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 3,
        visible: true
    },
    style: 'protomaps-light',
    view: { longitude: -0.017, latitude: 51.4904999, zoom: 14, pitch: 0, bearing: 0 }
};
const EDITED_MAP: typeof MAP = {
    ...MAP,
    config: { ...MAP.config, cx: 920, cy: 540 },
    style: 'protomaps-dark',
    view: { longitude: 2.3522, latitude: 48.8566, zoom: 16, pitch: 60, bearing: 45 }
};

let headId: string;
let scope: ScopeState;

beforeEach(async () => {
    documents.clear();
    const head = await commits.insert({
        projectId: PROJECT_ID,
        stageId: 'main',
        parentId: null,
        authorEmail: null,
        message: 'Working copy',
        isAutoSave: true,
        isMutableHead: true,
        content: {
            slides: [
                { id: 'map-slide', order: 0, name: 'Map', layers: [MAP] },
                { id: 'other-slide', order: 1, name: 'Other', layers: [] }
            ]
        }
    });
    headId = head.id;
    scope = {
        projectId: PROJECT_ID,
        commitId: headId,
        slideId: 'map-slide',
        layout: DEFAULT_STAGE_LAYOUT,
        layers: new Map([[MAP.numericId, structuredClone(EDITED_MAP)]]),
        dirty: true,
        mutationRevision: 1,
        hydrateCache: null
    };
    scopedState.set(SCOPE_ID, scope);
});

afterEach(() => {
    scopedState.delete(SCOPE_ID);
    mock.restore();
});

describe('map save and reload', () => {
    test('manual save persists the camera, position and style to the snapshot and working copy', async () => {
        const result = await saveScope(SCOPE_ID, 'Map view', false, 'editor@example.test');
        expect(result.success).toBe(true);
        expect(result.commitId).toBeDefined();
        const snapshot = await commits.findById(result.commitId!);
        const head = await commits.findById(headId);
        expect(snapshot?.content.slides[0].layers).toEqual([EDITED_MAP]);
        expect(head?.content.slides).toEqual(snapshot?.content.slides);
        expect(head?.parentId).toBe(snapshot?.id);
        expect(head?.isMutableHead).toBe(true);
        expect(snapshot?.isMutableHead).toBe(false);
        expect(snapshot?.authorEmail).toBe('editor@example.test');
        expect(head?.content.slides[1]).toEqual({
            id: 'other-slide',
            order: 1,
            name: 'Other',
            layers: []
        });
        expect(scope.dirty).toBe(false);

        // Drop live state so a refresh/reconnect must read the saved working copy.
        scope.layers.clear();
        expect(await seedScopeFromDb(SCOPE_ID)).toBe(true);
        expect(scope.layers.get(MAP.numericId)).toEqual(EDITED_MAP);
    });

    test('autosave also preserves the edited map after live state is discarded', async () => {
        expect((await saveScope(SCOPE_ID, 'Auto-save', true)).success).toBe(true);
        scope.layers.clear();
        await seedScopeFromDb(SCOPE_ID);
        expect(scope.layers.get(MAP.numericId)).toEqual(EDITED_MAP);
        expect(documents.size).toBe(1);
    });

    test('successive saves keep earlier snapshots immutable and reload the newest map', async () => {
        const first = await saveScope(SCOPE_ID, 'First map view', false);
        const nextMap = { ...EDITED_MAP, view: { ...EDITED_MAP.view, zoom: 18 } };
        scope.layers.set(MAP.numericId, nextMap);
        markScopeDirty(scope);
        const second = await saveScope(SCOPE_ID, 'Second map view', false);

        const firstSnapshot = await commits.findById(first.commitId!);
        const secondSnapshot = await commits.findById(second.commitId!);
        expect(firstSnapshot?.content.slides[0].layers).toEqual([EDITED_MAP]);
        expect(secondSnapshot?.parentId).toBe(firstSnapshot?.id);
        scope.layers.clear();
        await seedScopeFromDb(SCOPE_ID);
        expect(scope.layers.get(MAP.numericId)).toEqual(nextMap);
    });

    test('a failed working-copy write reports failure and leaves the map dirty', async () => {
        spyOn(raw, 'updateOne').mockRejectedValueOnce(new Error('Write failed'));
        spyOn(console, 'error').mockImplementation(() => {});

        const result = await saveScope(SCOPE_ID, 'Map view', false);

        expect(result.success).toBe(false);
        expect(scope.dirty).toBe(true);
        const head = await commits.findById(headId);
        expect(head?.parentId).toBeNull();
        expect(head?.content.slides[0].layers).toEqual([MAP]);
    });

    test('an edit arriving during save remains dirty for the next save', async () => {
        const insert = raw.insertOne.bind(raw);
        const newerMap = { ...EDITED_MAP, view: { ...EDITED_MAP.view, zoom: 19 } };
        spyOn(raw, 'insertOne').mockImplementationOnce(async (document) => {
            scope.layers.set(MAP.numericId, newerMap);
            markScopeDirty(scope);
            return insert(document);
        });

        expect((await saveScope(SCOPE_ID, 'Map view', false)).success).toBe(true);
        expect(scope.dirty).toBe(true);
        const head = await commits.findById(headId);
        expect(head?.content.slides[0].layers).toEqual([EDITED_MAP]);
        expect(scope.layers.get(MAP.numericId)).toEqual(newerMap);
    });
});

const { persistSlideMetadata, executeScopeCleanup, cancelScopeCleanup } =
    await import('./busState.persistence');

describe('slide persistence regressions', () => {
    test('an empty edited slide stays empty on reconnect', async () => {
        scope.layers.clear();
        await seedScopeFromDb(SCOPE_ID);
        expect([scope.dirty, scope.layers.size]).toEqual([true, 0]);
    });

    test('a stale gateway cannot replace a slide saved since it loaded', async () => {
        scope.layers.clear();
        scope.dirty = false;
        await seedScopeFromDb(SCOPE_ID);
        const slides = (await commits.findById(headId))!.content.slides;
        slides[0].layers = [];
        await commits.updateSlides(headId, slides, 0);
        scope.layers.set(EDITED_MAP.numericId, EDITED_MAP);
        markScopeDirty(scope);
        spyOn(console, 'error').mockImplementation(() => {});
        const result = await saveScope(SCOPE_ID, 'Stale auto-save', true);
        expect(result.success).toBe(false);
        expect(scope.dirty).toBe(true);
        expect((await commits.findById(headId))?.content.slides[0].layers).toEqual([]);
    });

    test('an old scope cannot recreate a removed slide', async () => {
        await commits.updateSlides(
            headId,
            [{ id: 'other-slide', order: 0, name: 'Other', layers: [] }],
            0
        );
        await saveScope(SCOPE_ID, 'Auto-save', true);
        expect((await commits.findById(headId))?.content.slides.map((s) => s.id)).toEqual([
            'other-slide'
        ]);
    });

    test('a missing head cannot be acknowledged as saved', async () => {
        documents.clear();
        const result = await saveScope(SCOPE_ID, 'Auto-save', true);
        expect([result.success, scope.dirty]).toEqual([false, true]);
    });

    test('a rename and an overlapping autosave both survive reload', async () => {
        const update = commits.updateSlides.bind(commits);
        let saving: ReturnType<typeof saveScope> | undefined;
        spyOn(commits, 'updateSlides').mockImplementationOnce(async (...args) => {
            saving = saveScope(SCOPE_ID, 'Auto-save', true);
            // Let a competing writer run without waiting for a queued task inside its own queue.
            await Bun.sleep(0);
            await update(...args);
        });
        expect(
            await persistSlideMetadata(headId, [{ id: 'map-slide', order: 0, name: 'Renamed' }])
        ).toBe(true);
        expect((await saving)?.success).toBe(true);
        const slide = (await commits.findById(headId))?.content.slides[0];
        expect(slide?.name).toBe('Renamed');
        expect(slide?.layers).toEqual([EDITED_MAP]);
    });

    test('failed cleanup retains the dirty slide for retry', async () => {
        spyOn(raw, 'updateOne').mockRejectedValueOnce(new Error('simulated write failure'));
        spyOn(console, 'error').mockImplementation(() => {});
        await executeScopeCleanup(SCOPE_ID);
        cancelScopeCleanup(SCOPE_ID);
        expect(scopedState.get(SCOPE_ID)).toBe(scope);
        expect(scope.dirty).toBe(true);
    });

    test('a manual project snapshot includes another dirty slide', async () => {
        scopedState.set(SCOPE_ID + 1, {
            ...scope,
            slideId: 'other-slide',
            layers: new Map([[MAP.numericId, MAP]])
        });
        try {
            const result = await saveScope(SCOPE_ID, 'Project checkpoint', false);
            expect(result.success).toBe(true);
            const snapshot = await commits.findById(result.commitId!);
            expect(snapshot?.content.slides[1].layers).toEqual([MAP]);
        } finally {
            scopedState.delete(SCOPE_ID + 1);
        }
    });
});
test('only explicit add can introduce a missing slide', async () => {
    const slides = [{ id: 'new', order: 2, name: 'New' }];
    expect(await persistSlideMetadata(headId, slides)).toBe(false);
    expect(await persistSlideMetadata(headId, slides, 'new')).toBe(true);
});

test('a failed hydration read cannot masquerade as an empty slide', async () => {
    scope.layers.clear();
    scope.dirty = false;
    spyOn(raw, 'findOne').mockRejectedValueOnce(new Error('temporary outage'));
    const failure = await seedScopeFromDb(SCOPE_ID).catch((error: unknown) => error);
    expect(failure).toEqual(new Error('temporary outage'));
    expect(await seedScopeFromDb(SCOPE_ID)).toBe(true);
    expect(scope.layers.get(MAP.numericId)).toEqual(MAP);
});

test('HEAD checkpoints stay private and immutable releases hydrate without history', async () => {
    const { canvasFor, storeLayer } = await import('../server/yjs/canvasBridge');
    scope.layers.clear();
    scope.dirty = false;
    expect(await seedScopeFromDb(SCOPE_ID)).toBe(true);
    const editor = {};
    storeLayer(scope, EDITED_MAP, editor);
    scope.dirty = true;
    const result = await saveScope(SCOPE_ID, 'Release', false);
    expect(result.success).toBe(true);
    const head = await commits.readCanvasHead(headId);
    expect(head?.checkpoints).toHaveLength(1);
    expect(await commits.findById(headId)).not.toHaveProperty('canvasCheckpoints');
    expect((await commits.readCanvasHead(result.commitId!))?.checkpoints).toHaveLength(0);
    for (const commitId of [headId, result.commitId!]) {
        const fresh = { ...scope, commitId, dirty: false, layers: new Map() };
        scopedState.set(SCOPE_ID, fresh);
        expect(await seedScopeFromDb(SCOPE_ID)).toBe(true);
        expect(fresh.layers.get(MAP.numericId)).toMatchObject(EDITED_MAP);
        if (commitId === headId) expect(canvasFor(fresh)?.replay(editor, 'undo')).toBe('empty');
        else expect(canvasFor(fresh)).toBeUndefined();
    }
});

test('a disconnected gateway retries a stale checkpoint and merges both edits before branching', async () => {
    const { canvasFor, storeLayer } = await import('../server/yjs/canvasBridge');
    const a = { ...scope, layers: new Map<number, Layer>(), dirty: false };
    const b = { ...a, layers: new Map<number, Layer>() };
    for (const gateway of [a, b]) {
        scopedState.set(SCOPE_ID, gateway);
        await seedScopeFromDb(SCOPE_ID);
    }
    storeLayer(b, { ...MAP, style: EDITED_MAP.style }, {});
    markScopeDirty(b);
    expect((await saveScope(SCOPE_ID, 'Gateway B', true)).success).toBe(true);
    scopedState.set(SCOPE_ID, a);
    const editor = {};
    storeLayer(a, { ...MAP, config: EDITED_MAP.config }, editor);
    markScopeDirty(a);
    const save = spyOn(commits, 'updateSlides').mockRejectedValueOnce(
        Error('Working copy changed during save. Retry the save.')
    );
    try {
        expect((await saveScope(SCOPE_ID, 'Gateway A', true)).success).toBe(true);
        expect(save).toHaveBeenCalledTimes(2);
    } finally {
        save.mockRestore();
    }
    const result = await saveScope(SCOPE_ID, 'Branch point', false);
    const snapshot = await commits.findById(result.commitId!);
    expect(snapshot?.content.slides[0].layers[0]).toMatchObject({
        style: EDITED_MAP.style,
        config: EDITED_MAP.config
    });
    const branch = await commits.insert({
        projectId: PROJECT_ID,
        stageId: 'main',
        parentId: snapshot!.id,
        authorEmail: null,
        message: 'HEAD',
        isAutoSave: false,
        isMutableHead: true,
        content: snapshot!.content
    });
    const fork = { ...a, commitId: branch.id, layers: new Map<number, Layer>(), dirty: false };
    scopedState.set(SCOPE_ID, fork);
    await seedScopeFromDb(SCOPE_ID);
    expect(canvasFor(fork)?.replay(editor, 'undo')).toBe('empty');
    expect(canvasFor(fork)?.identity(3)).not.toBe(canvasFor(a)?.identity(3));
    storeLayer(fork, MAP, editor);
    markScopeDirty(fork);
    expect((await saveScope(SCOPE_ID, 'Fork only', true)).success).toBe(true);
    expect((await commits.findById(headId))?.content.slides).toEqual(snapshot?.content.slides);
    expect((await commits.findById(snapshot!.id))?.content.slides).toEqual(
        snapshot?.content.slides
    );
});

test('slide programs round trip through metadata, canvas snapshots and cold hydration', async () => {
    const { persistSlideMetadata } = await import('./busState.persistence');
    const slides = (await commits.findById(headId))!.content.slides;
    const program = {
        kind: 'slide' as const,
        name: 'Globe',
        cue: 'London',
        parameters: { zoom: 5 }
    };
    const { replaySlideHistory } = await import('./busState.persistence');
    const changes: string[][] = [];
    const update = (before: typeof program | null, after: typeof program | null) =>
        persistSlideMetadata(
            headId,
            slides,
            undefined,
            {
                names: [],
                order: false,
                bindings: [{ id: 'map-slide', before, after }]
            },
            (_list, _revision, ids) => changes.push(ids),
            'a@test'
        );
    expect(await update(null, program)).toBe(true);
    const release = await saveScope(SCOPE_ID, 'With program', false);
    expect(await update(program, null)).toBe(true);
    expect(changes).toEqual([['map-slide'], ['map-slide']]);
    for (const direction of ['undo', 'redo'] as const)
        expect(await replaySlideHistory(headId, 'a@test', direction)).toMatchObject({
            changedPrograms: ['map-slide']
        });
    expect((await commits.findById(headId))!.content.slides[0]).not.toHaveProperty('program');
    const cold = { ...scope, commitId: release.commitId!, layers: new Map(), dirty: false };
    scopedState.set(SCOPE_ID, cold);
    await seedScopeFromDb(SCOPE_ID);
    expect(cold.program).toEqual(program);
});

test('slide history survives cold reads, keeps peer names and stays off published snapshots', async () => {
    const { persistSlideMetadata, replaySlideHistory } = await import('./busState.persistence');
    const current = (await commits.findById(headId))!.content.slides;
    const added = { id: 'new', name: 'New', order: current.length };
    const rows = [...current, added];
    expect(await persistSlideMetadata(headId, rows, 'new', undefined, undefined, 'a@test')).toBe(
        true
    );
    expect((await commits.readCanvasHead(headId))?.history).toBeTruthy();
    expect(await commits.findById(headId)).not.toHaveProperty('canvasHistory');
    expect(await replaySlideHistory(headId, 'none', 'undo')).toBe('empty');
    expect(
        await persistSlideMetadata(
            headId,
            rows.map((s, i) => (i ? s : { ...s, name: 'Peer' })),
            undefined,
            { names: [current[0].id], order: false },
            undefined,
            'b@test'
        )
    ).toBe(true);
    expect(await replaySlideHistory(headId, 'a@test', 'undo')).toMatchObject({
        slides: [{ name: 'Peer' }, { name: 'Other' }]
    });
    expect(await replaySlideHistory(headId, 'a@test', 'redo')).toMatchObject({
        slides: [{ name: 'Peer' }, { name: 'Other' }, added]
    });
    expect(
        await persistSlideMetadata(
            headId,
            [added, ...current].map((s, order) => ({ ...s, order })),
            undefined,
            { names: [], order: true },
            undefined,
            'a@test'
        )
    ).toBe(true);
    expect(await replaySlideHistory(headId, 'a@test', 'undo')).toMatchObject({
        slides: [{ name: 'Peer' }, { name: 'Other' }, added]
    });
    const saved = await saveScope(SCOPE_ID, 'Snapshot', false);
    expect(saved.success).toBe(true);
    expect((await commits.readCanvasHead(saved.commitId!))?.history).toBeUndefined();
});

test('a cold text-only writer cannot replace a checkpointed multi-layer slide', async () => {
    const { storeLayer } = await import('../server/yjs/canvasBridge');
    const empty = () => ({ ...scope, layers: new Map<number, Layer>(), dirty: false });
    const a = empty();
    scopedState.set(SCOPE_ID, a);
    await seedScopeFromDb(SCOPE_ID);
    const text = {
        numericId: 901,
        type: 'text',
        config: { ...MAP.config },
        textHtml: '<p>hello</p>',
        textRevision: 1
    } as Layer;
    storeLayer(a, text, {});
    markScopeDirty(a);
    expect((await saveScope(SCOPE_ID, 'initial', true)).success).toBe(true);
    const b = empty();
    scopedState.set(SCOPE_ID, b);
    storeLayer(b, text);
    markScopeDirty(b);
    expect((await saveScope(SCOPE_ID, 'cold writer', true)).success).toBe(false);
    const reopened = empty();
    scopedState.set(SCOPE_ID, reopened);
    await seedScopeFromDb(SCOPE_ID);
    expect(reopened.layers.get(MAP.numericId)).toEqual(MAP);
    expect(reopened.layers.has(901)).toBe(true);
});
