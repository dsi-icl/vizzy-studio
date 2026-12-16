// A logical clock per layer. Wall clocks are used for presentation time only.
// Concurrent commands resolve identically at every replica by origin ID.
export type PlaybackOrder = { counter: number; origin: string };
const clocks = new WeakMap<object, Map<number, PlaybackOrder>>();
export function forgetPlayback(scope: object | undefined, id: number) {
    if (scope) clocks.get(scope)?.delete(id);
}
export function orderPlayback(scope: object, id: number, origin: string, counter?: number) {
    let layers = clocks.get(scope);
    if (!layers) clocks.set(scope, (layers = new Map()));
    const previous = layers.get(id);
    const next = counter ?? (previous?.counter ?? 0) + 1;
    if (
        previous &&
        (previous.counter > next || (previous.counter === next && previous.origin >= origin))
    )
        return;
    const stamp = { counter: next, origin };
    layers.set(id, stamp);
    return stamp;
}
