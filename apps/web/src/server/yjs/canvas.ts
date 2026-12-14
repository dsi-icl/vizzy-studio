import { createHash, randomUUID } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

import * as Y from 'yjs';

import { canvasFields, layerFromFields } from '~/lib/canvasFields';
import type { Layer } from '~/lib/types';

const remote = Symbol('remote');
type RecordMap = Y.Map<unknown>;
type Actor = string | object;
type Delta = {
    id: number;
    field: string;
    before?: unknown;
    after?: unknown;
    from?: string;
    to?: string;
};
type Frame = { sequence: number; redo: boolean; changes: Delta[]; gesture?: string };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const local = new WeakMap<object, string>();
export function releaseCanvasHistory(editor?: object) {
    if (editor) local.delete(editor);
}
export function historyKey(email: string) {
    return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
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
    // Each history item is a separate Yjs key so editing one field does not resend the stack.
    private readonly journal = this.doc.getMap<Frame>('history');
    private readonly retired = this.doc.getMap<boolean>('retired');
    private readonly temporary = new Map<string, Frame>();
    addresses() {
        return {
            identities: Object.fromEntries(this.meta),
            retired: [...this.retired.keys()].map(Number)
        };
    }
    reserved(id: number) {
        return this.retired.has(String(id));
    }
    private history(actor: Actor) {
        if (typeof actor !== 'string' && !local.has(actor)) local.set(actor, randomUUID());
        const prefix = (typeof actor === 'string' ? historyKey(actor) : local.get(actor)!) + ':';
        const log = typeof actor === 'string' ? this.journal : this.temporary;
        const frames = [...log.entries()]
            .filter(([key]) => key.startsWith(prefix))
            .sort(([a, x], [b, y]) => x.sequence - y.sequence || a.localeCompare(b));
        // Bound abandoned tabs as well as each editor's own stack.
        const sequence =
            1 + Array.from(log.values()).reduce((last, frame) => Math.max(last, frame.sequence), 0);
        return { log, frames, prefix, sequence };
    }
    private transaction(
        id: number,
        editor: Actor | undefined,
        change: () => void,
        gesture?: string
    ) {
        const key = String(id);
        const old = this.layers.get(key);
        const fields = new Map(old?.entries());
        const from = this.identity(id);
        this.doc.transact(() => {
            change();
            if (!editor) return;
            const after = this.layers.get(key),
                to = this.identity(id);
            const changes: Delta[] = [];
            if (old !== after)
                changes.push({
                    id,
                    field: '',
                    before: old ? Object.fromEntries(fields) : undefined,
                    after: after?.toJSON(),
                    from,
                    to
                });
            else if (after)
                for (const field of new Set([...fields.keys(), ...after.keys()])) {
                    const before = fields.get(field),
                        value = after.get(field);
                    if (!same(before, value))
                        changes.push({ id, field, before, after: value, from, to });
                }
            if (!changes.length) return;
            const { log, frames, prefix, sequence } = this.history(editor);
            for (const [k, item] of frames) if (item.redo) log.delete(k);
            const last = frames.at(-1);
            if (
                gesture &&
                last &&
                !last[1].redo &&
                last[1].gesture === gesture &&
                last[1].changes.length < 4096
            ) {
                const merged = last[1].changes.slice();
                for (const delta of changes) {
                    const i = merged.findIndex((d) => d.id === id && d.field === delta.field);
                    if (i < 0) merged.push(delta);
                    else if (merged[i].to === delta.from && same(merged[i].after, delta.before))
                        merged[i] = { ...merged[i], after: delta.after, to: delta.to };
                    else merged.push(delta);
                }
                const effective = merged.filter((d) => d.from !== d.to || !same(d.before, d.after));
                if (effective.length) log.set(last[0], { ...last[1], changes: effective });
                else log.delete(last[0]);
            } else {
                for (const [k] of frames.slice(0, Math.max(0, frames.length - 99))) log.delete(k);
                if (log.size >= 512) {
                    const oldest = [...log.entries()].sort(
                        ([a, x], [b, y]) => x.sequence - y.sequence || a.localeCompare(b)
                    );
                    for (const [id] of oldest.slice(0, log.size - 511)) log.delete(id);
                }
                log.set(prefix + randomUUID(), {
                    sequence,
                    changes,
                    gesture,
                    redo: false
                });
            }
        }, editor ?? null);
    }
    upsert(layer: Layer, editor?: Actor, gesture?: string, identity?: string) {
        this.transaction(layer.numericId, editor, () => this.write(layer, identity), gesture);
    }
    private erase(key: string) {
        if (this.layers.has(key)) this.retired.set(key, true);
        this.layers.delete(key);
        this.meta.delete(key);
    }
    remove(id: number, editor?: Actor, gesture?: string) {
        this.transaction(id, editor, () => this.erase(String(id)), gesture);
    }
    replace(layers: Layer[]) {
        this.doc.transact(() => {
            const ids = new Set(layers.map((layer) => String(layer.numericId)));
            for (const id of [...this.layers.keys()]) if (!ids.has(id)) this.erase(id);
            for (const layer of layers) this.write(layer);
        });
    }
    replay(editor: Actor, direction: 'undo' | 'redo') {
        const { log, frames, sequence } = this.history(editor);
        const redo = direction === 'redo';
        const item = frames.filter(([, f]) => f.redo === redo).at(-1);
        if (!item) return 'empty';
        const [k, frame] = item;
        for (const d of frame.changes) {
            const row = this.layers.get(String(d.id));
            if (
                this.identity(d.id) !== (redo ? d.from : d.to) ||
                !same(d.field ? row?.get(d.field) : row?.toJSON(), redo ? d.before : d.after) ||
                (d.field !== 'config.locked' && row?.get('config.locked'))
            ) {
                log.delete(k);
                return 'conflict';
            }
        }
        this.doc.transact(() => {
            for (const d of frame.changes) {
                const key = String(d.id);
                const value = redo ? d.after : d.before;
                if (d.field) {
                    const row = this.layers.get(key)!;
                    if (value === undefined) row.delete(d.field);
                    else row.set(d.field, structuredClone(value));
                } else if (value === undefined) this.erase(key);
                else {
                    this.layers.set(
                        key,
                        new Y.Map(Object.entries(structuredClone(value as Record<string, unknown>)))
                    );
                    this.meta.set(key, (redo ? d.to : d.from)!);
                }
            }
            log.set(k, { ...frame, redo: !redo, sequence });
        }, editor);
        return frame.changes[0].id;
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
