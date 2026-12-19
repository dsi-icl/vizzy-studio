/// <reference types="bun" />
// Offline CPU and payload comparison. No WebSocket, DOM, GPU or media traffic.
import assert from 'node:assert/strict';

import type { Pose } from '../src/lib/layerWindow';
import { covers, intersects, sweptBounds, tileRange } from '../src/lib/spatialShadow';

const cols = 16,
    rows = 4,
    w = 1920,
    h = 1080,
    frames = 300,
    gateways = 2;
const tiles = Array.from({ length: cols * rows }, (_, id) => ({
    id,
    x: (id % cols) * w,
    y: Math.floor(id / cols) * h,
    w,
    h
}));
const sceneSize = 512;
const seed = (id: number): Pose => ({
    cx: (((id * 17) % 63) + 1) * 470,
    cy: (id * 97) % 4200,
    width: 640,
    height: 240,
    scaleX: 1,
    scaleY: 1,
    rotation: 45
});
function packet(id: number, f: number, wide: boolean) {
    const p = seed(id);
    const v = new DataView(new ArrayBuffer(33));
    v.setUint8(0, 5);
    v.setUint16(1, 1, true);
    v.setUint16(3, id, true);
    [
        wide ? 8 * w : p.cx + 60 * Math.min(f, frames - f),
        p.cy + 180 * Math.sin(f / 42),
        wide ? 16 * w : 640 + f,
        wide ? 4 * h : 240,
        1,
        1,
        f * 2
    ].forEach((n, i) => v.setFloat32(5 + i * 4, n, true));
    return v;
}
function decode(v: DataView): Pose {
    return {
        cx: v.getFloat32(5, true),
        cy: v.getFloat32(9, true),
        width: v.getFloat32(13, true),
        height: v.getFloat32(17, true),
        scaleX: v.getFloat32(21, true),
        scaleY: v.getFloat32(25, true),
        rotation: v.getFloat32(29, true)
    };
}
type Mode = 'broadcast' | 'scan' | 'bins';
type Delivery = (frame: number, tile: number, packet: DataView) => void;
function gateway(mode: Mode, trace: DataView[][], deliver?: Delivery) {
    let bytes = 0,
        visits = 0,
        sends = 0,
        repairs = 0,
        check = 0;
    const workers = Array.from({ length: gateways }, (_, worker) => ({
        local: tiles.filter((t) => t.id % gateways === worker),
        tracks: new Map<number, { last: DataView; until: Map<number, number>; sent: Int32Array }>()
    }));
    const send = (f: number, id: number, v: DataView) => {
        bytes += v.byteLength;
        sends++;
        check = (Math.imul(check, 31) + id + f + v.getUint16(3, true)) | 0;
        deliver?.(f, id, v);
    };
    const start = performance.now();
    for (let f = 0; f < trace.length; f++) {
        const now = f * 16;
        for (const v of trace[f])
            for (let worker = 0; worker < gateways; worker++) {
                const { local, tracks } = workers[worker];
                if (mode === 'broadcast') {
                    for (const t of local) send(f, t.id, v);
                    continue;
                }
                const id = v.getUint16(3, true);
                let track = tracks.get(id);
                if (!track) {
                    track = {
                        last: v,
                        until: new Map(local.map((t) => [t.id, now + 300])),
                        sent: new Int32Array(tiles.length).fill(-1)
                    };
                    tracks.set(id, track);
                }
                const box = sweptBounds(f ? decode(track.last) : seed(id), decode(v), { w, h }, 20);
                if (mode === 'scan') {
                    for (const tile of local) {
                        visits++;
                        if (covers(box, tile)) track.until.set(tile.id, now + 300);
                    }
                } else {
                    const range = tileRange(box, w, h, cols, rows);
                    for (let r = range.firstRow; r <= range.lastRow; r++)
                        for (let c = range.firstCol; c <= range.lastCol; c++) {
                            const n = r * cols + c;
                            if (n % gateways !== worker) continue;
                            visits++;
                            track.until.set(n, now + 300);
                        }
                }
                for (const [tile, expiry] of track.until) {
                    if (now > expiry) {
                        track.until.delete(tile);
                        continue;
                    }
                    if (track.sent[tile] < f - 1) {
                        send(f, tile, track.last);
                        repairs++;
                    }
                    send(f, tile, v);
                    track.sent[tile] = f;
                }
                track.last = v;
            }
    }
    return { ms: performance.now() - start, bytes, visits, sends, repairs, check };
}
// Same movement model and inventory on each screen. The dirty variant caches
// static geometry and keeps interpolating changed poses for 100 ms after arrival.
function client(inbox: DataView[][][], dirty: boolean) {
    let visits = 0,
        visible = 0,
        checksum = 0;
    const start = performance.now();
    for (const tile of tiles) {
        const scene = Array.from({ length: sceneSize }, (_, i) => ({
            pose: seed(i),
            target: seed(i),
            at: -100,
            shown: false
        }));
        const active = new Set(scene.keys());
        let count = 0,
            ids = 0;
        for (let f = 0; f < frames; f++) {
            const now = f * 16;
            for (const packet of inbox[tile.id][f]) {
                const id = packet.getUint16(3, true);
                const layer = scene[id];
                // Two records for the same layer in this tick mean baseline then target.
                if (layer.at === now) layer.pose = layer.target;
                layer.at = now;
                layer.target = decode(packet);
                active.add(id);
            }
            for (const id of active) {
                visits++;
                const layer = scene[id],
                    p = layer.pose;
                // At a regular 16ms sampling cadence the remaining interval shortens each frame.
                const t = Math.min(1, 16 / Math.max(1, 100 - (now - layer.at)));
                if (layer.at >= 0 && now - layer.at < 100)
                    for (const field of fields) p[field] += (layer.target[field] - p[field]) * t;
                const shown = intersects(p, tile, 20);
                count += Number(shown) - Number(layer.shown);
                if (shown !== layer.shown) ids ^= Math.imul(id + 1, 0x9e3779b1);
                layer.shown = shown;
                if (t === 1) {
                    layer.at = -100;
                    if (dirty) active.delete(id);
                }
            }
            visible += count;
            checksum = (Math.imul(checksum, 31) + count + ids) | 0;
        }
    }
    return { ms: performance.now() - start, visits, visible, checksum };
}
const fields = ['cx', 'cy', 'width', 'height', 'rotation', 'scaleX', 'scaleY'] as const;
function median(values: number[]) {
    return values.sort((a, b) => a - b)[values.length >> 1];
}
for (const [moving, wide] of [
    [1, false],
    [32, false],
    [32, true]
] as const) {
    const trace = Array.from({ length: frames }, (_, f) =>
        Array.from({ length: moving }, (_, id) => packet(id, f, wide))
    );
    let reference: DataView[][][] | undefined;
    for (const mode of ['broadcast', 'scan', 'bins'] as const) {
        const inbox = tiles.map(() => Array.from({ length: frames }, () => [] as DataView[]));
        const g = gateway(mode, trace, (f, t, v) => inbox[t][f].push(v));
        const ms = median(
            Array.from({ length: 11 }, () => {
                const sample = gateway(mode, trace);
                assert.equal(sample.check, g.check);
                return sample.ms;
            })
        );
        console.log(
            JSON.stringify({
                moving,
                wide,
                mode,
                bytes: g.bytes,
                tests: g.visits,
                sends: g.sends,
                repairs: g.repairs,
                gatewayUsPerTick: Math.round(((ms * 1000) / frames) * 10) / 10
            })
        );
        if (mode === 'scan') {
            reference = inbox;
            continue;
        }
        if (mode === 'bins' && reference)
            for (const t of tiles)
                for (let i = 0; i < frames; i++) {
                    const expected: DataView[] = reference[t.id][i],
                        got: DataView[] = inbox[t.id][i];
                    assert.equal(got.length, expected.length);
                    assert.ok(got.every((v, j) => v === expected[j]));
                }
        let checksum: number | undefined;
        for (const dirty of [false, true]) {
            const c = client(inbox, dirty);
            if (checksum !== undefined) assert.equal(c.checksum, checksum);
            checksum = c.checksum;
            const elapsed = median(Array.from({ length: 3 }, () => client(inbox, dirty).ms));
            console.log(
                JSON.stringify({
                    dirty,
                    layerChecks: c.visits,
                    clientUsPerTileTick:
                        Math.round(((elapsed * 1000) / frames / tiles.length) * 10) / 10
                })
            );
        }
    }
}
