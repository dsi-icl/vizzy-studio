import { afterAll, expect, mock, test } from 'bun:test';

import { SpatialShadow } from './spatialShadow';
import type { LayerWithWallComponentState } from './types';
import type { WallEngine as Engine } from './wallEngine';
import { anchorMotion, MOVE_LEAD } from './wallMotion';

mock.module('./busClient', () => ({
    BusClient: class {
        constructor(public args: { onMessage: (e: MessageEvent) => void }) {}
        onReady() {}
        onSocketStateChange() {}
    }
}));
const { WallEngine } = await import('./wallEngine');
afterAll(() => mock.restore());

const tile = { x: 0, y: 0, w: 1920, h: 1080 };
const pose = {
    cx: 900,
    cy: 500,
    width: 600,
    height: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    visible: true,
    zIndex: 1
};
function wall(viewport = tile) {
    const engine = Reflect.construct(WallEngine, ['test', viewport]) as Engine;
    const bus = Reflect.get(engine, 'bus') as { args: { onMessage: (e: MessageEvent) => void } };
    const shadow = new SpatialShadow(viewport);
    Reflect.set(engine, 'experiment', shadow);
    Reflect.set(engine, 'diagnosticUntil', Infinity);
    function register(numericId: number, cx = 900) {
        const layer = {
            type: 'shape',
            strokeWidth: 0,
            numericId,
            config: { ...pose, cx }
        } as LayerWithWallComponentState;
        engine.registerLayer(layer, {} as HTMLElement);
    }
    function send(data: ArrayBuffer) {
        bus.args.onMessage({ data } as MessageEvent);
    }
    return { engine, send, register, shadow };
}
function packet(n: number, count = 1) {
    const buf = new ArrayBuffer(3 + 30 * count);
    const v = new DataView(buf);
    v.setUint8(0, 5);
    v.setUint16(1, count, true);
    for (let i = 0; i < count; i++) {
        v.setUint16(3 + i * 30, i + 1, true);
        [
            900 + 19000 * (1 - Math.abs(150 - n) / 150),
            1000 + 1000 * Math.sin(n / 50),
            1250 + 500 * Math.cos(n / 45),
            54,
            n > 120 ? -1 : 1,
            1,
            n === 132 ? 359 : n === 133 ? 1 : n * 1.5
        ].forEach((x, k) => v.setFloat32(5 + i * 30 + k * 4, x, true));
    }
    return buf;
}
test('settled geometry sleeps until a move, resource wake, replacement or viewport change', () => {
    const { engine, register, send } = wall();
    for (let id = 1; id <= 512; id++) register(id);
    let visits = 0;
    function frame(t: number) {
        engine.renderLayers(t, (l) => {
            visits++;
            return l.numericId === 2 && t < 2;
        });
    }
    frame(1);
    frame(2);
    frame(3);
    expect(visits).toBe(513);
    const raw = packet(5, 32);
    const update = anchorMotion(raw, engine.layers, 100)!;
    expect(update.byteLength).toBe(11 + 32 * 58);
    expect(new Uint8Array(raw)[0]).toBe(5);
    send(update.buffer);
    frame(139);
    expect(visits).toBe(513);
    frame(140);
    frame(240);
    frame(280);
    expect(visits).toBe(577);
    engine.invalidateViewport();
    frame(300);
    expect(visits).toBe(1089);
    send(anchorMotion(packet(20), engine.layers, 310)!.buffer);
    register(1, 33);
    frame(365);
    expect(engine.layers.get(1)?.targetPos.cx).toBe(33);
    engine.removeLayer(1);
    expect(anchorMotion(raw, engine.layers, 400)).toBeUndefined();
    engine.clearLayers();
    frame(500);
    expect(visits).toBe(1090);
});
test('a late segment catches up and an older packet cannot rewind it', () => {
    const { engine, register, send } = wall();
    register(1);
    const first = anchorMotion(packet(5), engine.layers, 100)!;
    const last = anchorMotion(packet(15), engine.layers, 120)!;
    send(last.buffer);
    engine.renderLayers(500, () => false);
    const layer = engine.layers.get(1)!;
    expect(engine.calculateCurrentPosition(layer, 500).cx).toBe(2800);
    send(first.buffer);
    send(last.buffer.slice(0, -1));
    engine.renderLayers(550, () => false);
    expect(layer.targetPos.cx).toBe(2800);
});
test('64 tiles share a trajectory with jitter and reordering and recover after a dropped preview', () => {
    const layers = new Map([[1, { config: { ...pose } }]]);
    const packets = Array.from(
        { length: 300 },
        (_, n) => anchorMotion(packet(n), layers, 100 + n * 16)!.buffer
    );
    const reference: number[] = [],
        legacyReference: number[] = [];
    let legacyDifferent = 0;
    let full = 0,
        candidate = 0,
        drift = 0,
        different = 0;
    for (let i = 0; i < 64; i++) {
        const { engine, send, register, shadow } = wall({
            ...tile,
            x: (i % 16) * tile.w,
            y: Math.floor(i / 16) * tile.h
        });
        register(1);
        const legacy = wall(engine.viewport);
        legacy.register(1);
        let arrival = 0;
        legacy.engine.getServerTime = () => arrival;
        const moves = packets
            .map((data, n) => ({
                data,
                raw: packet(n),
                time: 100 + n * 16 + (i % 2 ? 16 : 0) + (n % 31 === 0 ? 23 : 0)
            }))
            .filter((_, n) => n !== 180 || i % 3 !== 1)
            .sort((a, b) => a.time - b.time);
        let next = 0;
        for (let now = 100; now < 5100; now += 16) {
            while (next < moves.length && moves[next].time <= now) {
                const move = moves[next++];
                arrival = move.time;
                legacy.send(move.raw);
                send(move.data);
            }
            legacy.engine.renderLayers(now, () => false);
            const old = legacy.engine.calculateCurrentPosition(legacy.engine.layers.get(1)!, now);
            if (!i) legacyReference[now] = old.cx;
            if (Math.abs(old.cx - legacyReference[now]) > 0.001) legacyDifferent++;
            engine.renderLayers(now, () => false);
            const p = engine.calculateCurrentPosition(engine.layers.get(1)!, now);
            if (!i) reference[now] = p.cx;
            if (p.cx !== reference[now]) {
                different++;
                expect(now - (100 + 180 * 16 + MOVE_LEAD)).toBeWithin(0, 16);
            }
            const a = (p.rotation * Math.PI) / 180;
            const w =
                Math.abs(p.width * p.scaleX * Math.cos(a)) / 2 +
                Math.abs(p.height * Math.sin(a)) / 2 +
                20;
            const h =
                Math.abs(p.width * p.scaleX * Math.sin(a)) / 2 +
                Math.abs(p.height * Math.cos(a)) / 2 +
                20;
            const t = engine.viewport;
            shadow.observe(
                1,
                p,
                p.cx + w > t.x && p.cx - w < t.x + t.w && p.cy + h > t.y && p.cy - h < t.y + t.h,
                20,
                now
            );
        }
        full += shadow.stats.fullBytes;
        candidate += shadow.stats.candidateBytes;
        drift += shadow.stats.divergent + shadow.stats.misses + shadow.stats.ghosts;
    }
    console.log('Anchored replay', { full, candidate, drift, different, legacyDifferent });
    expect(full).toBe((300 * 64 - 21) * 69);
    expect(candidate).toBeLessThan(full);
    expect(drift).toBe(0);
    expect(different).toBe(21);
    expect(legacyDifferent).toBeGreaterThan(different);
});
