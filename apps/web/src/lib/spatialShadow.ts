import type { Pose } from './layerWindow';
import type { Viewport } from './wallEngine';

const axes = ['cx', 'cy', 'width', 'height', 'rotation', 'scaleX', 'scaleY'] as const;
type Track = {
    start: Pose;
    target: Pose;
    at: number;
    last: Pose;
    omitted: boolean;
    holdUntil: number;
};
function poseAt(t: Track, now: number) {
    const f = Math.max(0, Math.min(1, (now - t.at) / 100));
    if (f === 1) return t.target;
    const pose = { ...t.start };
    for (const k of axes) pose[k] = t.start[k] + (t.target[k] - t.start[k]) * f;
    return pose;
}

// A circle enclosing every intermediate orientation. Width and scale can peak at
// different times. Multiplying endpoint maxima covers their interpolated product.
export function sweptBounds(a: Pose, b: Pose, t: Pick<Viewport, 'w' | 'h'>, padding: number) {
    const w = Math.max(a.width, b.width) * Math.max(Math.abs(a.scaleX), Math.abs(b.scaleX));
    const h = Math.max(a.height, b.height) * Math.max(Math.abs(a.scaleY), Math.abs(b.scaleY));
    const radius = Math.hypot(w, h) / 2 + padding + Math.max(t.w, t.h) * 0.22;
    return {
        left: Math.min(a.cx, b.cx) - radius,
        right: Math.max(a.cx, b.cx) + radius,
        top: Math.min(a.cy, b.cy) - radius,
        bottom: Math.max(a.cy, b.cy) + radius
    };
}
export function covers(bounds: ReturnType<typeof sweptBounds>, t: Viewport) {
    return (
        bounds.right >= t.x &&
        bounds.left <= t.x + t.w &&
        bounds.bottom >= t.y &&
        bounds.top <= t.y + t.h
    );
}
export function tileRange(
    bounds: ReturnType<typeof sweptBounds>,
    w: number,
    h: number,
    cols: number,
    rows: number
) {
    return {
        firstCol: Math.max(0, Math.ceil(bounds.left / w) - 1),
        lastCol: Math.min(cols - 1, Math.floor(bounds.right / w)),
        firstRow: Math.max(0, Math.ceil(bounds.top / h) - 1),
        lastRow: Math.min(rows - 1, Math.floor(bounds.bottom / h))
    };
}
export function intersects(p: Pose, t: Viewport, pad: number) {
    const angle = (p.rotation * Math.PI) / 180,
        c = Math.abs(Math.cos(angle)),
        s = Math.abs(Math.sin(angle));
    const w = Math.abs(p.width * p.scaleX) / 2,
        h = Math.abs(p.height * p.scaleY) / 2;
    return (
        Math.abs(p.cx - t.x - t.w / 2) < t.w / 2 + c * w + s * h + pad &&
        Math.abs(p.cy - t.y - t.h / 2) < t.h / 2 + s * w + c * h + pad
    );
}

// Receiver-side experiment only. None of these decisions control real delivery.
export class SpatialShadow {
    private tracks = new Map<number, Track>();
    private retained = 0;
    readonly stats = {
        packets: 0,
        records: 0,
        fullBytes: 0,
        candidateBytes: 0,
        omitted: 0,
        repairs: 0,
        fallback: 0,
        frames: 0,
        misses: 0,
        ghosts: 0,
        divergent: 0,
        loads: 0,
        unreadyFrames: 0,
        maxLoadMs: 0,
        lateLoads: 0
    };
    constructor(
        private readonly tile: Viewport,
        private readonly extraMargin = 0
    ) {}
    reset(id?: number) {
        if (id === undefined) this.tracks.clear();
        else this.tracks.delete(id);
    }
    private anchored = false;
    begin(count: number, anchored = false) {
        this.anchored = anchored;
        this.retained = 0;
        this.stats.packets++;
        this.stats.records += count;
        this.stats.fullBytes += anchored ? 11 + 58 * count : 3 + 30 * count;
    }
    keep(id: number) {
        this.reset(id);
        this.retained++;
        this.stats.fallback++;
    }
    move(id: number, start: Pose, target: Pose, now: number, padding: number) {
        if (
            !Number.isFinite(now + padding) ||
            !axes.every((k) => Number.isFinite(start[k]) && Number.isFinite(target[k])) ||
            Math.min(start.width, start.height, target.width, target.height) <= 0
        ) {
            this.keep(id);
            return;
        }
        const prev = this.tracks.get(id);
        const last = prev?.last ?? start;
        const near = covers(
            sweptBounds(
                this.anchored ? start : last,
                target,
                this.tile,
                padding + this.extraMargin
            ),
            this.tile
        );
        const holdUntil = near ? now + 300 : (prev?.holdUntil ?? now + 300);
        if (prev && !near && now > holdUntil) {
            this.stats.omitted++;
            prev.last = target;
            prev.omitted = true;
            return;
        }
        // A returning subscriber needs a baseline before its next 100ms interpolation.
        // Model a separate single-record correction packet, including its header.
        if (!this.anchored && prev?.omitted) {
            this.stats.repairs++;
            this.stats.candidateBytes += 33;
        }
        const from = this.anchored || !prev ? start : prev.omitted ? last : poseAt(prev, now);
        this.tracks.set(id, {
            start: from,
            target,
            at: now,
            last: target,
            omitted: false,
            holdUntil
        });
        this.retained++;
    }
    end() {
        if (this.retained)
            this.stats.candidateBytes += this.anchored
                ? 11 + 58 * this.retained
                : 3 + 30 * this.retained;
    }
    observe(id: number, actual: Pose, visible: boolean, padding: number, now: number) {
        const t = this.tracks.get(id);
        if (!t) return;
        this.stats.frames++;
        const predicted = poseAt(t, now);
        const shown = intersects(predicted, this.tile, padding);
        if (visible && !shown) this.stats.misses++;
        else if (!visible && shown) this.stats.ghosts++;
        else if (visible && axes.some((k) => Math.abs(actual[k] - predicted[k]) > 0.001))
            this.stats.divergent++;
    }
    loaded(ms: number, late: boolean) {
        this.stats.loads++;
        this.stats.maxLoadMs = Math.max(this.stats.maxLoadMs, Math.round(ms));
        if (late) this.stats.lateLoads++;
    }
    summary() {
        const s = this.stats;
        return (
            'shadow moves ' +
            s.candidateBytes +
            '/' +
            s.fullBytes +
            ' B · missing ' +
            s.misses +
            ' · stale ' +
            s.ghosts +
            ' · drift ' +
            s.divergent +
            ' · cold ' +
            s.lateLoads +
            '/' +
            s.loads +
            ' (' +
            s.maxLoadMs +
            ' ms max) · waiting ' +
            s.unreadyFrames
        );
    }
}
