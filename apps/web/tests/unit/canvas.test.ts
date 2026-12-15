import { test, expect } from 'bun:test';

import { rebaseDraft } from '../../src/lib/canvasFields';
import { SlideDrafts } from '../../src/lib/slideDrafts';
import type { Layer } from '../../src/lib/types';
import { Canvas, releaseCanvasHistory } from '../../src/server/yjs/canvas';
import { sameGateways } from '../../src/server/yjs/saveMembership';
import { recordSlides, replaySlides } from '../../src/server/yjs/slideHistory';
import { editIndex } from '../../src/server/yjs/slideIndex';

function scene() {
    const a = {},
        b = {};
    const layer: Layer = {
        type: 'shape',
        shape: 'rectangle',
        numericId: 7,
        fill: '#fff',
        strokeColor: '#000',
        strokeWidth: 1,
        strokeDash: [],
        cornerRadius: 0,
        config: {
            cx: 0,
            cy: 0,
            width: 80,
            height: 20,
            scaleX: 1,
            scaleY: 1,
            zIndex: 1,
            rotation: 0,
            visible: true
        }
    };
    const layers = new Canvas('slide', [layer]);
    function move(editor: object, patch: Partial<Layer['config']>) {
        const current = layers.get(7)!;
        const next = { ...current, config: { ...current.config, ...patch } };
        layers.upsert(next, editor);
    }
    return { a, b, layers, move };
}

test('undo and redo retain unrelated edits and are scoped to the editor', () => {
    const { a, b, move, layers } = scene();
    move(a, { cx: 80, rotation: 5 });
    move(b, { cy: 25, visible: false });
    expect(layers.replay({}, 'undo')).toBe('empty');
    layers.replay(a, 'undo');
    expect(layers.get(7)?.config).toMatchObject({ cx: 0, rotation: 0, cy: 25, visible: false });
    layers.replay(a, 'redo');
    expect(layers.get(7)?.config).toMatchObject({ cx: 80, rotation: 5, cy: 25, visible: false });
    layers.replay(b, 'undo');
    expect(layers.get(7)?.config).toMatchObject({ cx: 80, cy: 0, visible: true });
});

test('a conflicting resize cannot be partially undone or replayed', () => {
    const { a, b, move, layers } = scene();
    move(a, { width: 100, height: 40 });
    move(b, { height: 50 });
    expect(layers.replay(a, 'undo')).toBe('conflict');
    expect(layers.get(7)?.config).toMatchObject({ width: 100, height: 50 });
    layers.replay(b, 'undo');
    move(a, { height: 45 });
    expect(layers.replay(b, 'redo')).toBe('conflict');
});

test('a lock, numeric ID reuse and scope replacement invalidate old transforms', () => {
    for (const mode of ['lock', 'delete', 'replace']) {
        const { a, move, layers } = scene();
        move(a, { cx: 90 });
        if (mode === 'lock') move({}, { locked: true });
        else if (mode === 'delete') {
            const old = layers.get(7)!;
            layers.remove(7);
            layers.upsert(old);
        } else {
            releaseCanvasHistory(a);
            expect(layers.replay(a, 'undo')).toBe('empty');
            continue;
        }
        expect(layers.replay(a, 'undo')).toBe('conflict');
        expect(layers.get(7)?.config.cx).toBe(90);
    }
});

test('history is bounded and a new transform discards redo', () => {
    const { a, move, layers } = scene();
    for (let i = 1; i <= 101; i++) move(a, { cx: i });
    for (let i = 0; i < 100; i++) layers.replay(a, 'undo');
    expect(layers.get(7)?.config.cx).toBe(1);
    expect(layers.replay(a, 'undo')).toBe('empty');
    move(a, { cy: 5 });
    expect(layers.replay(a, 'redo')).toBe('empty');
});

test('independent legacy seeds converge after a partition and duplicated delivery', () => {
    const a = scene(),
        b = scene();
    const left: Uint8Array[] = [],
        right: Uint8Array[] = [];
    a.layers.onDelta((bytes) => left.push(bytes));
    b.layers.onDelta((bytes) => right.push(bytes));
    a.move(a.a, { cx: 24 });
    a.move(a.a, { width: 125 });
    b.move(b.a, { cy: 82 });
    for (const bytes of left.reverse()) b.layers.receive(bytes);
    for (const bytes of right) {
        a.layers.receive(bytes);
        a.layers.receive(bytes);
    }
    expect(a.layers.get(7)).toEqual(b.layers.get(7));
    const restored = new Canvas('slide', [], a.layers.checkpoint());
    expect(restored.get(7)?.config).toMatchObject({ cx: 24, cy: 82, width: 125 });
    expect(restored.replay(a.a, 'undo')).toBe('empty');
    expect(() => new Canvas('other', [], a.layers.checkpoint())).toThrow();
});
test('delete and create replay preserve identities', () => {
    const { layers, a } = scene();
    const source = layers.get(7)!;
    layers.upsert({ ...source, numericId: 8 }, a);
    const id = layers.identity(8);
    layers.remove(8, a);
    expect(layers.replay(a, 'undo')).toBe(8);
    expect(layers.identity(8)).toBe(id);
    expect(layers.replay(a, 'undo')).toBe(8);
    expect(layers.get(8)).toBeUndefined();
    expect(layers.replay(a, 'redo')).toBe(8);
    expect(layers.replay(a, 'redo')).toBe(8);
    expect(layers.get(8)).toBeUndefined();
});
test('reordering from a stale list preserves a rename and rejects resurrection', () => {
    const slides = ['a', 'b'].map((id, order) => ({ id, name: id, order }));
    const renamed = editIndex(slides, [{ ...slides[0], name: 'A' }, slides[1]], new Set());
    const next = editIndex(
        renamed.slides,
        slides.map((s) => ({ ...s, order: 1 - s.order })),
        new Set(),
        renamed.update,
        { names: [], order: true }
    );
    expect(next.slides.map((s) => s.name)).toEqual(['b', 'A']);
    expect(() => editIndex(slides.slice(1), slides, new Set(), next.update)).toThrow();
});

test('a disconnected edit rebases independent fields and respects removal, conflicts and locks', () => {
    const { layers, move, a } = scene();
    const base = layers.get(7)!;
    move(a, { cx: 80 });
    const local = layers.get(7)!;
    const other = (changes: Partial<Layer['config']>) => ({
        ...base,
        config: { ...base.config, ...changes }
    });
    expect(rebaseDraft(base, local, other({ cy: 42 }))?.config).toMatchObject({ cx: 80, cy: 42 });
    for (const remote of [undefined, other({ cx: 12 }), other({ locked: true })])
        expect(rebaseDraft(base, local, remote)).toBeUndefined();
});

test('explicit background operations survive stale editors and reject concurrent replacement', () => {
    const first = { id: 's', name: 'Start', order: 0 };
    const program = {
        kind: 'slide' as const,
        name: 'Globe',
        parameters: { zoom: 3 },
        cue: 'world'
    };
    const apply = (before: typeof program | null, after: typeof program | null) => ({
        names: [],
        order: false,
        bindings: [{ id: 's', before, after }]
    });
    const a = editIndex([first], [first], new Set(), undefined, apply(null, program));
    const b = editIndex(a.slides, [{ ...first, name: 'Changed' }], new Set(), a.update);
    expect(b.slides[0]).toEqual({ ...first, name: 'Changed', program });
    expect(() =>
        editIndex(
            b.slides,
            [first],
            new Set(),
            b.update,
            apply(null, { ...program, name: 'Other' })
        )
    ).toThrow('Background changed');
    const c = editIndex(b.slides, [first], new Set(), b.update, apply(program, null));
    expect(c.slides[0]).not.toHaveProperty('program');
    expect(() => editIndex([], [first], new Set(), c.update, apply(null, program))).toThrow();
});

test('grouped edits recover from a checkpoint and stay isolated by author', () => {
    const { layers } = scene();
    const source = layers.get(7)!;
    const other = new Canvas('slide', [source]);
    layers.onDelta((bytes) => other.receive(bytes));
    for (let id = 7; id < 12; id++) {
        if (id !== 7) layers.upsert({ ...source, numericId: id });
        layers.upsert(
            { ...source, numericId: id, config: { ...source.config, cx: 42 } },
            'a@test',
            'drag-one'
        );
    }
    other.upsert({ ...other.get(7)!, config: { ...other.get(7)!.config, cy: 18 } }, 'b@test');
    const restored = new Canvas('slide', [], other.checkpoint());
    expect(restored.replay('unknown', 'undo')).toBe('empty');
    expect(restored.replay('a@test', 'undo')).toBe(7);
    for (let id = 7; id < 12; id++) expect(restored.get(id)?.config.cx).toBe(0);
    expect(restored.get(7)?.config.cy).toBe(18);
    const restarted = new Canvas('slide', [], restored.checkpoint());
    expect(restarted.replay('a@test', 'redo')).toBe(7);
    for (let id = 7; id < 12; id++) expect(restarted.get(id)?.config.cx).toBe(42);
    restarted.upsert({ ...source, config: { ...source.config, cx: 73 } }, 'b@test');
    expect(restarted.replay('a@test', 'undo')).toBe('conflict');
    expect(restarted.get(8)?.config.cx).toBe(42);
    restarted.remove(7, 'a@test');
    expect(new Canvas('slide', [], restarted.checkpoint()).reserved(7)).toBe(true);
});

test('undo deletion restores full content, background and private checkpoint without reverting a peer rename', () => {
    const a = { id: 'a', name: 'Title', order: 0, layers: [] };
    const b = {
        id: 'b',
        name: 'Body',
        order: 1,
        layers: [{ numericId: 42 }],
        program: { kind: 'slide' as const, name: 'Atlas' }
    };
    const c = { id: 'c', name: 'End', order: 2, layers: [] };
    const checkpoint = { slideId: 'b', fingerprint: 'b', update: 'saved' };
    const original = { content: { slides: [a, b, c] }, checkpoints: [checkpoint] };
    const remaining = [a, { ...c, order: 1 }];
    const history = recordSlides(original, remaining, 'a');
    const head = {
        content: { slides: [{ ...a, name: 'Renamed' }, remaining[1]] },
        history,
        checkpoints: []
    };
    expect(replaySlides(head, 'b', 'undo')).toBe('empty');
    const restored = replaySlides(head, 'a', 'undo');
    if (typeof restored === 'string') throw Error(restored);
    expect(restored.slides).toEqual([{ ...a, name: 'Renamed' }, b, c]);
    expect(restored.checkpoints).toEqual([checkpoint]);
    const next = {
        ...restored,
        content: { slides: restored.slides },
        indexUpdate: restored.update
    };
    expect(replaySlides(next, 'a', 'redo')).toMatchObject({
        slides: head.content.slides,
        checkpoints: []
    });
    restored.slides[1].layers.push({ numericId: 43 });
    expect(replaySlides(next, 'a', 'redo')).toBe('conflict');
});

test('a duplicate can be undone and redone unless someone edited it', () => {
    const a = { id: 'a', name: 'A', order: 0, layers: [{ numericId: 1 }] };
    const b = { ...a, id: 'b', order: 1, layers: [{ numericId: 2 }] };
    const history = recordSlides({ content: { slides: [a] }, checkpoints: [] }, [a, b], 'a');
    const head = { content: { slides: [a, b] }, history, checkpoints: [] };
    const removed = replaySlides(head, 'a', 'undo');
    if (typeof removed === 'string') throw Error(removed);
    expect(removed.slides).toEqual([a]);
    expect(replaySlides({ ...removed, content: { slides: [a] } }, 'a', 'redo')).toMatchObject({
        slides: [a, b]
    });
    b.name = 'Edited';
    expect(replaySlides(head, 'a', 'undo')).toBe('conflict');
});

test('one drag returning to the original position does not bury a previous gesture', () => {
    const { layers } = scene();
    for (const [cx, gesture] of [
        [6, 'first'],
        [7, 'second'],
        [6, 'second']
    ] as const) {
        const layer = layers.get(7)!;
        layers.upsert({ ...layer, config: { ...layer.config, cx } }, 'author', gesture);
    }
    expect(layers.replay('author', 'undo')).toBe(7);
    expect(layers.get(7)?.config.cx).toBe(0);
});

test('parked edits return only to the same slide, commit and project', () => {
    const drafts = new SlideDrafts<string>();
    const scope = { project: 'p', commit: 'c', slide: 's' };
    drafts.switchTo(scope);
    drafts.rows.set(7, 'local edit');
    drafts.switchTo();
    expect(drafts.size).toBe(1);
    expect(drafts.pending('c')).toEqual(['s']);
    for (const key of ['project', 'commit', 'slide']) {
        drafts.switchTo({ ...scope, [key]: 'other' });
        expect(drafts.rows.size).toBe(0);
    }
    drafts.switchTo(scope);
    expect(drafts.rows.get(7)).toBe('local edit');
    expect(drafts.pending('c')).toHaveLength(0);
    drafts.rows.delete(7);
    expect(drafts.size).toBe(0);
});
test('membership changes and a stale discovery view invalidate save acknowledgements', () => {
    const before = new Set(['a', 'b']);
    const status = { readiness: 'ready', stale: false, members: [{ boot: 'b' }, { boot: 'a' }] };
    expect(sameGateways(before, status)).toBe(true);
    expect(sameGateways(before, { ...status, stale: true })).toBe(false);
    expect(sameGateways(before, { ...status, members: [{ boot: 'a' }, { boot: 'c' }] })).toBe(
        false
    );
});
