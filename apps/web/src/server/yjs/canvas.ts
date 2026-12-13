import { randomUUID } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

import * as Y from 'yjs';

import { canvasFields, layerFromFields } from '~/lib/canvasFields';
import type { Layer } from '~/lib/types';

const remote = Symbol('remote');
type RecordMap = Y.Map<unknown>;
type Entry = { id: number; key: string; expected: unknown; identity?: string };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const guard = Symbol('changed properties');

// A connection may switch slides. Do not keep disconnected undo managers on live docs.
const managers = new WeakMap<object, { doc: Y.Doc; manager: Y.UndoManager }>();
export function releaseCanvasHistory(editor?: object) {
    if (!editor) return;
    const history = managers.get(editor);
    history?.manager.destroy();
    managers.delete(editor);
}

export class Canvas {
    readonly doc = new Y.Doc();
    readonly layers = this.doc.getMap<RecordMap>('layers');
    readonly meta = this.doc.getMap<string>('identity');
    readonly version = 1;
    private readonly address: string;
    constructor(address: string, seed: Layer[], checkpoint?: string) {
        this.address = address;
        if (checkpoint) this.merge(checkpoint);
        else {
            // Replicas opening a legacy HEAD independently must allocate identical seed structs.
            const client = this.doc.clientID;
            this.doc.clientID = 1;
            this.doc.transact(() => {
                this.doc.getMap('schema').set('version', 1);
                this.doc.getMap('schema').set('address', address);
                for (const layer of [...seed].sort((a, b) => a.numericId - b.numericId))
                    this.write(layer, address + '/' + layer.numericId);
            }, remote);
            this.doc.clientID = client;
        }
        if (
            this.doc.getMap('schema').get('version') !== this.version ||
            this.doc.getMap('schema').get('address') !== address
        )
            throw Error('Unexpected canvas schema or scope');
    }
    identity(id: number) {
        return this.meta.get(String(id));
    }
    private write(layer: Layer, identity?: string) {
        const key = String(layer.numericId);
        let map = this.layers.get(key);
        const fields = canvasFields(layer);
        if (!map || map.get('type') !== layer.type) {
            map = new Y.Map();
            this.layers.set(key, map);
            this.meta.set(key, identity ?? randomUUID());
        }
        for (const k of [...map.keys()]) if (!fields.has(k)) map.delete(k);
        for (const [k, value] of [...fields].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
            if (!same(map.get(k), value)) map.set(k, structuredClone(value));
        }
    }
    get(id: number, live?: Layer) {
        const row = this.layers.get(String(id));
        return row ? structuredClone(layerFromFields(id, row.entries(), live)) : undefined;
    }
    project(live: Map<number, Layer>) {
        return Array.from(this.layers.keys(), (key) => this.get(+key, live.get(+key))!).sort(
            (a, b) => a.config.zIndex - b.config.zIndex || a.numericId - b.numericId
        );
    }
    private manager(editor: object) {
        const existing = managers.get(editor);
        if (existing?.doc === this.doc) return existing.manager;
        releaseCanvasHistory(editor);
        const manager = new Y.UndoManager([this.layers, this.meta], {
            trackedOrigins: new Set([editor]),
            captureTimeout: 0
        });
        managers.set(editor, { doc: this.doc, manager });
        return manager;
    }
    private transaction(id: number, editor: object | undefined, change: () => void) {
        const manager = editor ? this.manager(editor) : undefined;
        const previous = manager?.undoStack.at(-1);
        const before = this.layers.get(String(id));
        const fields = new Map(before?.entries());
        this.doc.transact(change, editor ?? null);
        const item = manager?.undoStack.at(-1);
        if (!manager || !item || item === previous) return;
        const after = this.layers.get(String(id));
        const entries: Entry[] = [];
        if (before !== after) entries.push({ id, key: '', expected: after?.toJSON() });
        else
            for (const key of new Set([...fields.keys(), ...after!.keys()])) {
                if (!same(fields.get(key), after!.get(key)))
                    entries.push({ id, key, expected: after!.get(key) });
            }
        item.meta.set(
            guard,
            entries.map((e) => ({ ...e, identity: this.identity(id) }))
        );
        if (manager.undoStack.length > 100) manager.undoStack.shift();
    }
    upsert(layer: Layer, editor?: object) {
        this.transaction(layer.numericId, editor, () => this.write(layer));
    }
    remove(id: number, editor?: object) {
        this.transaction(id, editor, () => {
            this.layers.delete(String(id));
            this.meta.delete(String(id));
        });
    }
    replace(layers: Layer[]) {
        this.doc.transact(() => {
            const ids = new Set(layers.map((layer) => String(layer.numericId)));
            for (const id of [...this.layers.keys()])
                if (!ids.has(id)) {
                    this.layers.delete(id);
                    this.meta.delete(id);
                }
            for (const layer of layers) this.write(layer);
        });
    }
    replay(editor: object, direction: 'undo' | 'redo') {
        const manager = this.manager(editor);
        const stack = direction === 'undo' ? manager.undoStack : manager.redoStack;
        const item = stack.at(-1);
        if (!item) return 'empty';
        const entries = item.meta.get(guard) as Entry[];
        const read = ({ id, key }: Entry) => {
            const layer = this.layers.get(String(id));
            return key ? layer?.get(key) : layer?.toJSON();
        };
        if (
            !entries?.length ||
            entries.some(
                (e) =>
                    this.identity(e.id) !== e.identity ||
                    !same(read(e), e.expected) ||
                    (e.key !== 'config.locked' &&
                        this.layers.get(String(e.id))?.get('config.locked'))
            )
        ) {
            stack.pop();
            return 'conflict';
        }
        if (!manager[direction]()) return 'conflict';
        const inverse = (direction === 'undo' ? manager.redoStack : manager.undoStack).at(-1);
        inverse?.meta.set(
            guard,
            entries.map((e) => ({ ...e, expected: read(e), identity: this.identity(e.id) }))
        );
        return entries[0].id;
    }
    checkpoint() {
        return deflateRawSync(Y.encodeStateAsUpdate(this.doc)).toString('base64');
    }
    merge(encoded: string) {
        this.receive(
            inflateRawSync(Buffer.from(encoded, 'base64'), { maxOutputLength: 64 * 1024 * 1024 })
        );
    }
    receive(bytes: Uint8Array) {
        Y.applyUpdate(this.doc, bytes, remote);
    }
    onDelta(send: (bytes: Uint8Array) => void) {
        this.doc.on('update', (bytes: Uint8Array, origin: unknown) => {
            if (origin !== remote) send(bytes);
        });
    }
}
