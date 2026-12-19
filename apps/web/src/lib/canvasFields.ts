import type { Layer } from './types';

// Keep composite resources atomic. Independent config keys may be edited concurrently.
export function canvasFields(layer: Layer) {
    const fields = new Map<string, unknown>();
    for (const [key, value] of Object.entries(layer)) {
        if (
            value === undefined ||
            [
                'playback',
                'config',
                'numericId',
                'isUploading',
                'progress',
                'mediaProgress',
                '__proto__',
                'constructor',
                'prototype'
            ].includes(key)
        )
            continue;
        fields.set(key, value);
    }
    for (const [key, value] of Object.entries(layer.config)) {
        if (value !== undefined) fields.set('config.' + key, value);
    }
    return fields;
}
export function changedFields(before: Layer, after: Layer) {
    const a = canvasFields(before),
        b = canvasFields(after);
    return [...new Set([...a.keys(), ...b.keys()])].filter(
        (k) => JSON.stringify(a.get(k)) !== JSON.stringify(b.get(k))
    );
}
export function patchLayer(current: Layer, next: Layer, keys: string[]) {
    const target = canvasFields(current),
        source = canvasFields(next);
    for (const key of keys) {
        if (key === 'type') continue;
        if (source.has(key)) target.set(key, source.get(key));
        else target.delete(key);
    }
    return layerFromFields(current.numericId, target, current);
}
export function layerFromFields(
    numericId: number,
    fields: Iterable<[string, unknown]>,
    live?: Layer
): Layer {
    const config: [string, unknown][] = [];
    const body: [string, unknown][] = [];
    for (const [key, value] of fields) {
        if (key.startsWith('config.')) config.push([key.slice(7), value]);
        else body.push([key, value]);
    }
    const layer = {
        ...Object.fromEntries(body),
        numericId,
        config: Object.fromEntries(config)
    } as Layer;
    if (layer.type === 'video')
        layer.playback =
            live?.type === 'video'
                ? live.playback
                : { status: 'paused', anchorMediaTime: 0, anchorServerTime: 0 };
    return layer;
}

export function rebaseDraft(base: Layer, local: Layer, remote?: Layer) {
    if (!remote || remote.config.locked || base.type !== remote.type || local.type !== base.type)
        return;
    const keys = changedFields(base, local);
    const concurrent = new Set(changedFields(base, remote));
    const remaining = new Set(changedFields(local, remote));
    if (keys.some((k) => concurrent.has(k) && remaining.has(k))) return;
    return patchLayer(remote, local, keys);
}
