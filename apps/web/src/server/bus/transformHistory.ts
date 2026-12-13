import type { Layer, LayerPositionState } from '~/lib/types';

const fields = ['cx', 'cy', 'width', 'height', 'rotation', 'scaleX', 'scaleY'] as const;
type Change = { key: keyof LayerPositionState; before: number; after: number };
type Step = { id: number; type: Layer['type']; lifetime: object; changes: Change[] };
type History = { undo: Step[]; redo: Step[] };
type Layers = Map<number, Layer>;

// Each editor scope registration belongs to a single connection and slide.
// Deletion, replacement and reconnect must never transfer an old edit to a new layer.
const histories = new WeakMap<object, History>();
const lifetimes = new WeakMap<Layers, Map<number, object>>();

export function forgetTransforms(layers: Layers, id?: number) {
    if (id === undefined) lifetimes.delete(layers);
    else lifetimes.get(layers)?.delete(id);
}

export function recordTransform(editor: object, layers: Layers, next: Layer) {
    const id = next.numericId;
    const old = layers.get(id);
    if (!old || old.type !== next.type || old.config.locked || next.config.locked) return;
    const changes = fields
        .filter((key) => old.config[key] !== next.config[key])
        .map((key) => ({ key, before: old.config[key], after: next.config[key] }));
    if (
        !changes.length ||
        changes.some((c) => !Number.isFinite(c.before) || !Number.isFinite(c.after))
    )
        return;
    const ids = lifetimes.get(layers) ?? new Map<number, object>();
    lifetimes.set(layers, ids);
    const lifetime = ids.get(id) ?? {};
    ids.set(id, lifetime);
    const history: History = histories.get(editor) ?? { undo: [], redo: [] };
    histories.set(editor, history);
    history.redo.length = 0;
    history.undo.push({ id, type: next.type, lifetime, changes });
    if (history.undo.length > 100) history.undo.shift();
}

export function replayTransform(editor: object, layers: Layers, direction: 'undo' | 'redo') {
    const history = histories.get(editor);
    const step = history?.[direction].pop();
    if (!step || !history) return 'empty';
    const layer = layers.get(step.id);
    const expected = direction === 'undo' ? 'after' : 'before';
    if (
        !layer ||
        layer.type !== step.type ||
        layer.config.locked ||
        lifetimes.get(layers)?.get(step.id) !== step.lifetime ||
        step.changes.some((c) => layer.config[c.key] !== c[expected])
    )
        return 'conflict';
    const config = { ...layer.config };
    for (const c of step.changes) config[c.key] = direction === 'undo' ? c.before : c.after;
    const updated = { ...layer, config };
    layers.set(step.id, updated);
    history[direction === 'undo' ? 'redo' : 'undo'].push(step);
    return updated;
}
