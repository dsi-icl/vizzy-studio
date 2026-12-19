import { describe, expect, mock, test } from 'bun:test';

import type { EditorState } from '../../src/lib/editorStore.types';
import type { LayerWithEditorState } from '../../src/lib/types';

// The menu is worked out from the state given; the live store (and its server calls) stays out.
let live: Partial<EditorState> = {};
mock.module('../../src/lib/editorStore', () => ({
    useEditorStore: { getState: () => live, setState: () => {} }
}));

const { actionForKey, isAvailable, runAction, slideMenuFor, slideMenuIds } =
    await import('../../src/lib/editorActions');
const { useEditorRequests } = await import('../../src/lib/editorRequests');

const config = (zIndex: number, extra: Record<string, unknown> = {}) => ({
    cx: 100,
    cy: 100,
    width: 200,
    height: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex,
    visible: true,
    ...extra
});

const shape = (id: number, extra: Record<string, unknown> = {}) =>
    ({
        numericId: id,
        type: 'shape',
        shape: 'rectangle',
        config: config(id, extra),
        fill: '#000000',
        strokeColor: '#ffffff',
        strokeDash: [],
        strokeWidth: 2,
        cornerRadius: 0
    }) as LayerWithEditorState;
const line = (id: number) =>
    ({
        numericId: id,
        type: 'line',
        config: config(id),
        line: [0, 0, 10, 10],
        strokeColor: '#ffffff',
        strokeDash: [],
        strokeWidth: 2
    }) as unknown as LayerWithEditorState;
const text = (id: number) =>
    ({
        numericId: id,
        type: 'text',
        config: config(id),
        textHtml: '<p>Hi</p>'
    }) as LayerWithEditorState;
const image = (id: number) =>
    ({ numericId: id, type: 'image', config: config(id), url: '/a.png' }) as LayerWithEditorState;
const element = (id: number) =>
    ({
        numericId: id,
        type: 'web',
        config: config(id),
        url: 'vizzy:element/Chart',
        proxy: false,
        scale: 1
    }) as LayerWithEditorState;

function state(layers: LayerWithEditorState[], selected: number[]) {
    return {
        projectId: 'p',
        layers: new Map(layers.map((l) => [l.numericId, l])),
        selectedLayerIds: selected.map(String)
    } as unknown as EditorState;
}

const menu = (layers: LayerWithEditorState[], selected: number[]) =>
    slideMenuIds(slideMenuFor(state(layers, selected)));

describe('the slide menu lists what applies to the selection (decision 89)', () => {
    const common = ['cut', 'copy', 'paste', 'duplicate', 'delete', 'arrange'];

    test('empty stage: paste, select all, add here, background, snap and grid', () => {
        expect(menu([shape(1)], [])).toEqual([
            'paste',
            'select-all',
            'add-here',
            'background',
            'snap',
            'grid'
        ]);
    });

    test('an empty slide has nothing to select', () => {
        expect(menu([], [])).not.toContain('select-all');
    });

    test('a shape: its styles first, then the common items', () => {
        expect(menu([shape(1)], [1])).toEqual([
            'fill',
            'stroke',
            'thickness',
            'dash',
            ...common,
            'lock',
            'hide',
            'rename'
        ]);
    });

    test('a drawn line has no fill', () => {
        expect(menu([line(1)], [1]).slice(0, 3)).toEqual(['stroke', 'thickness', 'dash']);
    });

    test('a shape and a line share stroke, thickness and dash', () => {
        const items = menu([shape(1), line(2)], [1, 2]);
        expect(items.slice(0, 3)).toEqual(['stroke', 'thickness', 'dash']);
        expect(items).not.toContain('fill');
    });

    test('text, media and a live element each lead with their own items', () => {
        expect(menu([text(1)], [1])[0]).toBe('edit-text');
        expect(menu([image(1)], [1]).slice(0, 2)).toEqual(['replace-media', 'show-in-media']);
        expect(menu([element(1)], [1])[0]).toBe('edit-code');
    });

    test('several layers: align, and distribute from three; no rename', () => {
        const alignItems = (layers: LayerWithEditorState[]) =>
            slideMenuFor(
                state(
                    layers,
                    layers.map((l) => l.numericId)
                )
            )
                .flat()
                .find((e) => e.kind === 'submenu' && e.label === 'Align');
        const two = menu([shape(1), shape(2)], [1, 2]);
        expect(two).toContain('align');
        expect(two).not.toContain('rename');
        expect(alignItems([shape(1), shape(2)])).not.toMatchObject({
            items: expect.arrayContaining(['distribute-horizontal'])
        });
        expect(alignItems([shape(1), shape(2), shape(3)])).toMatchObject({
            items: expect.arrayContaining(['distribute-horizontal', 'distribute-vertical'])
        });
    });

    test('mixed kinds get no kind items', () => {
        expect(menu([shape(1), text(2)], [1, 2])[0]).toBe('cut');
    });

    test('a locked layer offers no kind items but can be unlocked', () => {
        const items = menu([shape(1, { locked: true })], [1]);
        expect(items[0]).toBe('cut');
        expect(items).toContain('lock');
    });

    test('stays around a dozen items', () => {
        for (const items of [
            menu([shape(1)], [1]),
            menu([shape(1), shape(2), shape(3)], [1, 2, 3]),
            menu([image(1)], [1])
        ])
            expect(items.length).toBeLessThanOrEqual(13);
    });
});

describe('keys run the same actions', () => {
    const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
        actionForKey({
            key: k,
            metaKey: false,
            ctrlKey: false,
            shiftKey: false,
            altKey: false,
            ...mods
        });

    test('clipboard, arrange and tools', () => {
        expect(key('c', { metaKey: true })).toBe('copy');
        expect(key('d', { ctrlKey: true })).toBe('duplicate');
        expect(key('Backspace')).toBe('delete');
        expect(key(']', { metaKey: true })).toBe('bring-forward');
        expect(key('}', { metaKey: true, shiftKey: true })).toBe('bring-to-front');
        expect(key('t')).toBe('add-text');
        expect(key('T', { shiftKey: true })).toBeNull();
        expect(key('c', { altKey: true, metaKey: true })).toBeNull();
    });
});

describe('slide rows run the same registry (decision 89)', () => {
    const slide = (id: string, order: number) => ({ id, order, name: id, layers: [] });
    const rows = (calls: string[], count = 3) =>
        ({
            slides: Array.from({ length: count }, (_, i) => slide('s' + i, i)).reverse(),
            activeSlideId: 's0',
            copySlide: async (x: { id: string }) => void calls.push('copy ' + x.id),
            reorderSlides: (next: { id: string }[]) =>
                void calls.push('order ' + next.map((x) => x.id).join(' '))
        }) as unknown as EditorState;
    const row = (id: string) => ({ slide: id });

    test('moves leave out the ends; delete leaves out the last slide', () => {
        const s = rows([]);
        expect(isAvailable('move-slide-earlier', s, row('s0'))).toBe(false);
        expect(isAvailable('move-slide-later', s, row('s0'))).toBe(true);
        expect(isAvailable('move-slide-later', s, row('s2'))).toBe(false);
        expect(isAvailable('delete-slide', s, row('s1'))).toBe(true);
        expect(isAvailable('delete-slide', rows([], 1), row('s0'))).toBe(false);
        expect(isAvailable('duplicate-slide', s, row('gone'))).toBe(false);
    });

    test('duplicate, move and rename act on the row’s slide', () => {
        const calls: string[] = [];
        live = rows(calls);
        expect(runAction('duplicate-slide', row('s1'))).toBe(true);
        expect(runAction('move-slide-later', row('s0'))).toBe(true);
        expect(runAction('move-slide-earlier', row('s0'))).toBe(false);
        expect(calls).toEqual(['copy s1', 'order s1 s0 s2']);
        runAction('rename-slide', row('s2'));
        expect(useEditorRequests.getState().renameSlide).toBe('s2');
        live = {};
    });
});
