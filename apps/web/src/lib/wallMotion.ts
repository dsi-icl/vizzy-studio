import type { Pose } from './layerWindow';

export const WALL_MOVE = 0x28;
export const MOVE_DURATION = 100;
export const MOVE_LEAD = 40;
const keys = ['cx', 'cy', 'width', 'height', 'scaleX', 'scaleY', 'rotation'] as const;

export function readPose(view: DataView, offset: number): Pose {
    return {
        cx: view.getFloat32(offset, true),
        cy: view.getFloat32(offset + 4, true),
        width: view.getFloat32(offset + 8, true),
        height: view.getFloat32(offset + 12, true),
        scaleX: view.getFloat32(offset + 16, true),
        scaleY: view.getFloat32(offset + 20, true),
        rotation: view.getFloat32(offset + 24, true)
    };
}

type Segment = { at: number; start: Pose; target: Pose };
// A committed replacement changes object identity, even when the numeric id is reused.
const segments = new WeakMap<Pose, Segment>();

// Preserve the editor packet's target block. Only the originating gateway computes
// the trailer. Replicas can forward it unchanged or fall back to the original bytes.
export function anchorMotion(
    raw: ArrayBuffer,
    layers: ReadonlyMap<number, { config: Pose }>,
    now: number
) {
    const view = new DataView(raw);
    if (view.byteLength < 3 || view.getUint8(0) !== 5) return;
    const count = view.getUint16(1, true);
    if (!count || raw.byteLength !== 3 + count * 30) return;
    let at = now + MOVE_LEAD;
    const records = [];
    const seen = new Set<number>();
    for (let i = 0; i < count; i++) {
        const offset = 3 + i * 30;
        const id = view.getUint16(offset, true);
        const config = layers.get(id)?.config;
        if (!config || seen.has(id)) return;
        seen.add(id);
        const target = readPose(view, offset + 2);
        if (!keys.every((key) => Number.isFinite(target[key]) && Number.isFinite(config[key])))
            return;
        const prev = segments.get(config);
        if (prev) at = Math.max(at, prev.at + 0.001);
        records.push({ config, target, prev });
    }
    const data = new Uint8Array(raw.byteLength + 8 + 28 * count);
    data.set(new Uint8Array(raw));
    data[0] = WALL_MOVE;
    const trailer = new DataView(data.buffer, raw.byteLength);
    trailer.setFloat64(0, at, true);
    let cursor = 8;
    for (const { config, target, prev } of records) {
        const f = prev ? Math.min(1, (at - prev.at) / MOVE_DURATION) : 0;
        for (const key of keys) {
            trailer.setFloat32(
                cursor,
                prev ? prev.start[key] + (prev.target[key] - prev.start[key]) * f : config[key],
                true
            );
            cursor += 4;
        }
        segments.set(config, { at, start: readPose(trailer, cursor - 28), target });
    }
    return data;
}

// Hold a small number of batches for delivery jitter. Do not delay committed edits.
export class MotionQueue {
    private pending: { at: number; view: DataView; owners: (Pose | undefined)[] }[] = [];
    clear() {
        this.pending.length = 0;
    }
    enqueue(view: DataView, layers: ReadonlyMap<number, { config: Pose }>) {
        if (view.byteLength < 3 || view.getUint8(0) !== WALL_MOVE) return;
        const count = view.getUint16(1, true);
        if (!count || view.byteLength !== 11 + 58 * count) return;
        const at = view.getFloat64(3 + 30 * count, true);
        if (!Number.isFinite(at)) return;
        const owners = Array.from(
            { length: count },
            (_, i) => layers.get(view.getUint16(3 + 30 * i, true))?.config
        );
        let index = this.pending.length;
        while (index && this.pending[index - 1].at > at) index--;
        this.pending.splice(index, 0, { at, view, owners });
        if (this.pending.length > 64) this.pending.shift();
    }
    drain(now: number, apply: (view: DataView, at: number, owners: (Pose | undefined)[]) => void) {
        while (this.pending.length && this.pending[0].at <= now) {
            const item = this.pending.shift()!;
            apply(item.view, item.at, item.owners);
        }
    }
}
