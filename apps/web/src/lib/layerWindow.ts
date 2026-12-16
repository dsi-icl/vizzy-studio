export type Pose = {
    cx: number;
    cy: number;
    width: number;
    height: number;
    scaleX: number;
    scaleY: number;
    rotation: number;
};
type Tile = { x: number; y: number; w: number; h: number };
type Phase = 'active' | 'preloading' | 'suspended' | 'detached';
export type WindowState = { phase: Phase; pose: Pose; tile: Tile };
export type Sample = (
    pose: Pose,
    target: Pose,
    tile: Tile,
    visible: boolean,
    now: number
) => boolean;

function near(p: Pose, t: Tile, pad: number) {
    const a = (p.rotation * Math.PI) / 180,
        c = Math.abs(Math.cos(a)),
        s = Math.abs(Math.sin(a));
    const w = Math.abs(p.width * p.scaleX) / 2,
        h = Math.abs(p.height * p.scaleY) / 2;
    return (
        Math.abs(p.cx - t.x - t.w / 2) <= t.w / 2 + w * c + h * s + pad &&
        Math.abs(p.cy - t.y - t.h / 2) <= t.h / 2 + h * c + w * s + pad
    );
}
const fields = ['cx', 'cy', 'width', 'height', 'rotation', 'scaleX', 'scaleY'] as const;
function geometry(p: Pose): Pose {
    const { cx, cy, width, height, scaleX, scaleY, rotation } = p;
    return { cx, cy, width, height, scaleX, scaleY, rotation };
}
// Sample the actual interpolated pose. Forecasting can only warm a layer, never hide it.
export class LayerWindow {
    private request?: { start: number; late: boolean; report: (ms: number, late: boolean) => void };
    measure(report?: (ms: number, late: boolean) => void) {
        this.request = report
            ? { start: performance.now(), late: this.current?.phase === 'active', report }
            : undefined;
    }
    get awaitingReady() {
        return !!this.request;
    }
    ready() {
        const load = this.request;
        this.request = undefined;
        if (load) load.report(performance.now() - load.start, load.late);
    }
    current?: WindowState;
    needsFrame = false;
    private lastNear = -Infinity;
    private lastTime = 0;
    private listeners = new Set<(state: WindowState) => void>();
    subscribe(listener: (state: WindowState) => void) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
    sample(p: Pose, target: Pose, tile: Tile, visible: boolean, now: number) {
        if (visible && this.request) this.request.late = true;
        const previous = this.current;
        const pad = Math.max(tile.w, tile.h) * 0.22;
        const dt = now - this.lastTime;
        this.lastTime = now;
        let warm = visible || near(p, tile, pad) || near(target, tile, pad);
        const stationaryWarm = warm;
        if (!warm && previous && dt > 0 && dt < 150) {
            const factor = Math.min(16, 300 / dt);
            const limit = Math.max(tile.w, tile.h);
            const advance = (v: number) => Math.max(-limit, Math.min(limit, v * factor));
            const dx = advance(p.cx - previous.pose.cx),
                dy = advance(p.cy - previous.pose.cy);
            const turn = advance(p.rotation - previous.pose.rotation);
            if (dx || dy || turn)
                warm = near(
                    { ...geometry(p), cx: p.cx + dx, cy: p.cy + dy, rotation: p.rotation + turn },
                    tile,
                    pad
                );
        }
        // After a long idle period the previous warm sample may be arbitrarily old.
        if (warm || previous?.phase === 'active' || previous?.phase === 'preloading')
            this.lastNear = now;
        const phase: Phase = visible
            ? 'active'
            : warm
              ? 'preloading'
              : now - this.lastNear < 2500
                ? 'suspended'
                : 'detached';
        // Forecast warmth expires on a stationary sample. Suspended media must still detach.
        this.needsFrame =
            (warm && !stationaryWarm) || phase === 'suspended' || (visible && this.awaitingReady);
        if (
            previous?.phase === phase &&
            previous.tile === tile &&
            fields.every((k) => previous.pose[k] === p[k])
        )
            return phase;
        this.current = { phase, pose: geometry(p), tile };
        if (phase !== 'detached' && (phase !== 'suspended' || previous?.phase !== phase))
            for (const listener of this.listeners) listener(this.current);
        return phase;
    }
}
