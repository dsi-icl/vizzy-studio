// Keep request identities out of serialized layers. A scope owns its own ID namespace.
const requests = new WeakMap<Map<number, unknown>, Map<number, string>>();

export function classifyCreation(layers: Map<number, unknown>, id: number, requestId: string) {
    const ids = requests.get(layers) ?? new Map<number, string>();
    if (layers.has(id)) return ids.get(id) === requestId ? 'retry' : 'conflict';
    requests.set(layers, ids);
    ids.set(id, requestId);
    return 'create';
}

export function forgetCreation(layers: Map<number, unknown>, id?: number) {
    if (id === undefined) requests.delete(layers);
    else requests.get(layers)?.delete(id);
}
