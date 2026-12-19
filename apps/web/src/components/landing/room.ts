/**
 * The landing room (decision 80, revised): the Observatory as a model in a dark room, drawn on one
 * 2D canvas. The wall is the room's main light: its 64 screens flicker with fragments of published
 * work, which assemble across the whole wall into a release cover from the back of the room
 * outwards, hold while the title passes beneath, then scatter again. Each screen's light pools
 * softly on a matte floor below it and spills dimly out of the entrance; a faint warm glow fills
 * the room. The wall stands on its floor in a matte dark shell, with no sheen. The camera orbits by
 * drag, pinch, wheel and keys and drifts back after a few seconds. Leaving moves the camera briefly
 * towards the entrance while the screen fades to black (`ScreenVeil`).
 *
 * Covers are assembled from each published project's hero images, laid across the whole wall
 * (GAL-71 until full-wall stills exist); the kit's panoramas stand in where a project has none, and
 * alone when nothing is published. The room is dark in both themes: it is artwork, not page chrome.
 */

import lunarOrbit from './art/lunar-orbit.jpg';
import oceanCurrents from './art/ocean-currents.jpg';
import solarTerrain from './art/solar-terrain.jpg';

// ---------- Tuning (adjust here) ----------

/** Where the model sits: centred between the bar and the caption, scaled to fit. */
export const COMPOSITION = {
    /** Largest share of the stage width the model (with its shell) may take. */
    fitWidth: 0.9,
    /** Largest share of the height between the bar and the caption it may take. */
    fitHeight: 0.8,
    /** Clear space kept below the bar and above the caption, in CSS pixels. */
    margin: 12,
    /** Distance of the camera from the room's centre, in ring radii (perspective strength). */
    distance: 5.75
};

/** The room's light. Opacities are 0–1. */
export const LIGHT = {
    /** The room and its floor: near black, matte. */
    room: '#060607',
    floor: '#0b0b0d',
    /** The faint warm ambient glow around the model. */
    ambient: 0.07,
    ambientTint: '228,138,88',
    /** Each screen's pool of light on the floor beneath it. */
    pool: 0.6,
    /** How far in from the wall a pool's centre lies (share of the radius), and its size. */
    poolReach: 0.8,
    poolSize: 0.42,
    /** Light spilling out of the entrance towards the viewer. */
    spill: 0.2,
    /** Share of the wall's colour taken off, so it reads as a lit room, not a neon sign. */
    desaturate: 0.3,
    /** Share of the floor light's colour kept (the rest goes grey). */
    floorColour: 0.6,
    /** Darkening of the wall towards its ends. */
    vignette: 0.55,
    /** The matte shell outside the screens, its top rim and its ends. */
    shell: '#141417',
    rim: '#26262b',
    endFace: '#1b1b1f'
};

/** The assemble/scatter cycle, in milliseconds (as the dark model). */
export const CYCLE = {
    /** One cover's whole cycle: fragments, assemble, hold, scatter. */
    period: 16000,
    /** Fragments only, before the cover starts to assemble. */
    fragments: 7000,
    /** From the start of the assembly to the start of the scatter. */
    hold: 5200,
    /** Spread of the assembly from the back of the room to the entrance, and per row. */
    sweep: 1400,
    rowDelay: 90,
    /** One screen's own fade into the cover, and out of it, and the scatter's spread. */
    cellIn: 700,
    cellOut: 600,
    scatterSpread: 1500,
    /** When the title shows, from the start of the assembly, and its fade. */
    titleIn: 1800,
    titleOut: 5000,
    titleFade: 400,
    /** Reduced motion and `#still`: the moment held, from the start of the assembly. */
    still: 2600,
    /** A fragment stays on for `on` to `on + onSpread`, then off for `off` to `off + offSpread`. */
    on: 3500,
    onSpread: 3500,
    off: 2500,
    offSpread: 4000,
    /** Repaint interval while idle (about 30 frames a second). */
    frame: 32
};

/** The orbit: the slow sway at rest, and the drift back after a drag. */
export const ORBIT = {
    /** Resting yaw, elevation (radians) and zoom. */
    origin: [0, 0.338, 1] as [number, number, number],
    sway: 0.106,
    bob: 0.012,
    /** Seconds per sway. */
    period: 26,
    /** Seconds a drag is held before drifting back, and the drift's time constant. */
    hold: 6,
    drift: 1.6
};

/** Leaving for the Gallery: a short move towards the entrance under a fade to black. */
export const LEAVE = {
    /** Move and fade together. */
    moveMs: 650,
    /** Share of the move after which the fade starts. */
    fadeFrom: 0.45,
    /** How far the camera moves in, in ring radii, and the elevation it ends at. */
    approach: 1.5,
    elevation: 0.24,
    /** The Gallery fading in from black. */
    revealMs: 250,
    /** Reduced motion and `#still`: the fade alone. */
    stillFadeMs: 300
};

/** Canvas resolution cap. */
const DPR_CAP = 2;

// ---------- The model ----------

export interface RoomCover {
    title: string;
    /** Image URLs laid side by side across the wall; empty for a panorama. */
    images: string[];
}

interface Item {
    title: string;
    tex: HTMLCanvasElement | null;
}

interface Blob {
    ox: number;
    oy: number;
    shift: number;
    speed: number;
    phase: number;
    outer: number;
    k: number;
}

interface Cell {
    c: number;
    r: number;
    /** Fragment opacity, its target and the time to the next change (ms). */
    a: number;
    target: number;
    next: number;
    /** Share of the cover shown on this screen. */
    mix: number;
    scatter: number;
    blob: Blob[] | null;
    hue: number;
    /** A fragment: a screen-sized piece of a cover. */
    source: { item: number; c: number; r: number } | null;
}

type Pose = [number, number, number];
type Point = [number, number, number];

// The Data Observatory: 16 × 4 screens of 1920 × 1080 on a 313° ring.
const WALL = { cols: 16, rows: 4, w: 1920, h: 1080, arc: 313 };

const { sin, cos, abs, acos, max, min, round, PI: pi } = Math;
const tau = pi * 2;
const clip = (x: number, a = 0, b = 1) => max(a, min(b, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const ratio = (WALL.cols * WALL.w) / (WALL.rows * WALL.h);
const A = (WALL.arc * pi) / 180;
const H = A / ratio / 2;
/** The shell's radius, just outside the screens. */
const R1 = 1.012;
/** The entrance, which stays put on screen while the camera moves towards it. */
const DOOR: Point = [0, -H * 0.4, -0.92];
const ringAt = (t: number, yaw: number, r: number): [number, number] => [
    r * sin((t * A) / 2 + yaw),
    r * cos((t * A) / 2 + yaw)
];

const TW = 3072;
const TH = round(TW / ratio);
const CW = TW / WALL.cols;
const CH = TH / WALL.rows;
const WARM = '228,138,88';
const PANORAMAS = [solarTerrain, oceanCurrents, lunarOrbit];

function canvas(w: number, h: number) {
    const img = document.createElement('canvas');
    img.width = w;
    img.height = h;
    return img;
}
function context(c: HTMLCanvasElement, settings?: CanvasRenderingContext2DSettings) {
    const ctx = c.getContext('2d', settings);
    if (!ctx) throw new Error('Canvas 2D is unavailable');
    return ctx;
}
function grad(g: CanvasGradient, ...cs: string[]) {
    cs.forEach((v, i) => g.addColorStop(i / (cs.length - 1), v));
    return g;
}
/** A soft elliptical pool of light. */
function glow(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    rgb: string,
    opacity: number
) {
    if (opacity <= 0 || w <= 0 || h <= 0) return;
    c.save();
    c.translate(x, y);
    c.scale(w, h);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${rgb},${opacity})`);
    g.addColorStop(0.5, `rgba(${rgb},${opacity * 0.4})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
}
function load(src: string) {
    return new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
    });
}
/** Draws an image to fill a box, cropping the overflow (object-fit: cover). */
function drawCover(
    c: CanvasRenderingContext2D,
    img: HTMLImageElement,
    x: number,
    y: number,
    w: number,
    h: number
) {
    const s = max(w / img.width, h / img.height);
    const sw = w / s;
    const sh = h / s;
    c.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** A point at rest (orbit origin, unit focal length, centred on 0, 0). */
function unitAtRest(x: number, y: number, z: number): [number, number] {
    const el = ORBIT.origin[1];
    const s = 1 / (COMPOSITION.distance + z * cos(el) - y * sin(el));
    return [x * s, (-y * cos(el) - z * sin(el)) * s];
}
/** The model's box at rest: the ring with its shell, standing on the floor. */
const REST_BOX = (() => {
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    const add = ([x, y]: [number, number]) => {
        box.left = min(box.left, x);
        box.right = max(box.right, x);
        box.top = min(box.top, y);
        box.bottom = max(box.bottom, y);
    };
    for (let i = 0; i <= 64; i++) {
        const [x, z] = ringAt(-1 + i / 32, 0, R1);
        add(unitAtRest(x, H, z));
        add(unitAtRest(x, -H, z));
    }
    return box;
})();

export interface RoomCallbacks {
    /** The cover's title and how visible it is. */
    caption: (title: string, opacity: number) => void;
    /** The wall's average colour, as `r,g,b`. */
    wash: (rgb: string) => void;
    /** The model's box on the stage at rest, in CSS pixels. */
    frame: (box: { x: number; y: number; w: number; h: number }) => void;
}

export class Room {
    private readonly stage: HTMLCanvasElement;
    private readonly on: RoomCallbacks;
    private items: Item[] = [];
    private still: boolean;
    private dirty = true;
    private clock = 0;
    private last = 0;
    private probedAt = -1e9;
    private raf = 0;
    private seed = 20261217;
    private readonly cells: Cell[];
    private readonly mosaic = canvas(TW, TH);
    private readonly pen = context(this.mosaic);
    private readonly probe = canvas(WALL.cols, WALL.rows);
    private readonly probePen = context(this.probe, { willReadFrequently: true });
    private pools: string[] = Array.from({ length: WALL.cols }, () => WARM);
    private lamp = WARM;
    private pose: Pose = [...ORBIT.origin];
    private base: Pose = [...ORBIT.origin];
    private sway = 0;
    private delay = 0;
    private bounds = { top: 0, bottom: 0 };
    private leaving: {
        start: number;
        from: Pose;
        veil: (opacity: number) => void;
        black: () => void;
    } | null = null;
    private move = 0;
    private gone = false;
    private generation = 0;
    gesturing = false;

    constructor(stage: HTMLCanvasElement, still: boolean, on: RoomCallbacks) {
        this.stage = stage;
        this.on = on;
        this.still = still;
        this.cells = Array.from({ length: WALL.cols * WALL.rows }, (_, i) => ({
            c: i % WALL.cols,
            r: Math.floor(i / WALL.cols),
            a: 0,
            target: 0,
            next: this.rnd() < 0.7 ? this.rnd() * 300 : 2500 + this.rnd() * 5000,
            mix: 0,
            scatter: this.rnd(),
            blob: null,
            hue: 0,
            source: null
        }));
        this.setStill(still);
        this.raf = requestAnimationFrame(this.tick);
    }

    destroy() {
        cancelAnimationFrame(this.raf);
        this.generation++;
    }

    /** Seeded, so captures are repeatable. */
    private rnd() {
        this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
        return this.seed / 4294967296;
    }

    /** Reduced motion and `#still`: the assembled cover, held. */
    setStill(still: boolean) {
        this.still = still;
        if (still) {
            this.clock = CYCLE.fragments + CYCLE.still;
            for (const k of this.cells) {
                k.a = 1;
                k.target = 1;
                this.content(k);
            }
            this.base = [...ORBIT.origin];
            this.pose = [...ORBIT.origin];
        }
        this.dirty = true;
    }

    /** The space the model is centred in: below the bar, above the caption (CSS pixels). */
    setBounds(top: number, bottom: number) {
        this.bounds = { top, bottom };
        this.dirty = true;
    }

    invalidate() {
        this.dirty = true;
    }

    /** Replaces the covers; the kit's panoramas stand in when there are none. */
    setCovers(covers: RoomCover[]) {
        const generation = ++this.generation;
        const list: RoomCover[] = covers.length
            ? covers
            : PANORAMAS.map(() => ({ title: '', images: [] }));
        this.items = list.map((cover) => ({ title: cover.title, tex: null }));
        let spare = 0;
        list.forEach((cover, index) => {
            const pano = cover.images.length ? null : PANORAMAS[spare++ % PANORAMAS.length];
            const sources = pano ? [pano] : cover.images;
            void Promise.all(sources.map(load)).then((images) => {
                if (generation !== this.generation) return;
                const loaded = images.filter((img): img is HTMLImageElement => img !== null);
                if (!loaded.length) return;
                this.items[index].tex = this.texture(loaded, pano !== null);
                this.dirty = true;
            });
        });
        this.dirty = true;
    }

    private texture(images: HTMLImageElement[], panorama: boolean) {
        const tex = canvas(TW, TH);
        const c = context(tex);
        if (panorama) {
            // The panorama fills the wall's height at the back of the room and mirrors outwards
            // to both ends, as in the kit.
            const img = images[0];
            const pw = (img.width * TH) / img.height;
            const x0 = (TW - pw) / 2;
            const n = Math.ceil(x0 / pw);
            for (let k = -n; k <= n; k++) {
                c.save();
                c.translate(x0 + (k + (k & 1)) * pw, 0);
                c.scale(k & 1 ? -1 : 1, 1);
                c.drawImage(img, 0, 0, pw, TH);
                c.restore();
            }
        } else {
            // A cover: the project's hero images assembled side by side across the whole wall.
            const n = max(1, round(ratio / 1.8));
            const pw = TW / n;
            for (let i = 0; i < n; i++) drawCover(c, images[i % images.length], i * pw, 0, pw, TH);
        }
        return tex;
    }

    /** Gives a screen new content: a piece of a cover, or a soft drifting colour. */
    private content(k: Cell) {
        const ready = this.items.flatMap((it, i) => (it.tex ? [i] : []));
        const blob = !ready.length || this.rnd() < 0.45;
        k.hue = 170 + this.rnd() * 200;
        k.blob = blob
            ? Array.from({ length: 3 }, () => ({
                  ox: 0.15 + this.rnd() * 0.7,
                  oy: 0.2 + this.rnd() * 0.6,
                  shift: -90 + this.rnd() * 240,
                  speed: 0.0004 + this.rnd() * 0.0005,
                  phase: this.rnd() * 6.3,
                  outer: 0.5 + this.rnd() * 0.25,
                  k: 0.6 + this.rnd() * 0.35
              }))
            : null;
        k.source = blob
            ? null
            : {
                  item: ready[Math.floor(this.rnd() * ready.length)],
                  c: Math.floor(this.rnd() * WALL.cols),
                  r: Math.floor(this.rnd() * WALL.rows)
              };
    }

    /** Holds the camera where it is for a few seconds before it drifts back and sways again. */
    hold(time = ORBIT.hold) {
        this.base = [...this.pose];
        this.sway = 0;
        this.delay = time;
        this.dirty = true;
    }

    get camera(): Pose {
        return [...this.pose];
    }

    setCamera(yaw: number, pitch: number, zoom: number) {
        this.pose = [clip(yaw, -0.74, 0.74), clip(pitch, 0.14, 0.58), clip(zoom, 0.75, 1.35)];
        this.hold();
    }

    resetCamera() {
        this.setCamera(...ORBIT.origin);
    }

    /**
     * Leaves the room: freezes the cycle, moves towards the entrance (not when still) and fades
     * the screen to black through `veil`, then calls `black` once a fully black frame is shown.
     */
    leave(veil: (opacity: number) => void, black: () => void) {
        if (this.leaving || this.gone) return;
        this.leaving = { start: performance.now(), from: [...this.pose], veil, black };
    }

    cancelLeave() {
        if (!this.leaving) return;
        this.leaving.veil(0);
        this.leaving = null;
        this.move = 0;
        this.hold(0);
    }

    private readonly tick = (now: number) => {
        this.raf = requestAnimationFrame(this.tick);
        if (document.hidden || this.gone) {
            this.last = now;
            return;
        }
        const leaving = this.leaving;
        if (leaving) {
            // Elapsed time over a fixed duration; the cycle and the wall's mosaic stay frozen.
            const k = clip((now - leaving.start) / (this.still ? LEAVE.stillFadeMs : LEAVE.moveMs));
            if (!this.still) {
                this.move = easeInOut(k);
                this.paint();
            }
            const fade = this.still ? k : clip((k - LEAVE.fadeFrom) / (1 - LEAVE.fadeFrom));
            leaving.veil(k >= 1 ? 1 : smooth(fade));
            if (k >= 1) {
                // Let the fully black frame reach the screen before the route changes.
                this.leaving = null;
                this.gone = true;
                requestAnimationFrame(() => requestAnimationFrame(leaving.black));
            }
            this.last = now;
            return;
        }
        const animate = !this.still || this.gesturing;
        const due = now - this.last >= (this.gesturing ? 15 : CYCLE.frame);
        if (!this.dirty && !(animate && due)) return;
        const dt = min(200, now - this.last);
        this.last = now;
        if (!this.still && !this.gesturing) {
            this.clock += dt;
            if (this.delay > 0) this.delay -= dt / 1000;
            else {
                // After the hold, the camera drifts back towards the front of the room.
                const ease = 1 - Math.exp(-dt / 1000 / ORBIT.drift);
                this.base = this.base.map((v, i) => v + (ORBIT.origin[i] - v) * ease) as Pose;
                this.sway += (dt / 1000 / ORBIT.period) * tau;
                this.pose = [
                    this.base[0] + ORBIT.sway * sin(this.sway),
                    this.base[1] + ORBIT.bob * sin(this.sway * 2),
                    this.base[2]
                ];
            }
        }
        this.cycle(this.still ? 0 : dt, now);
        this.paint();
        this.dirty = false;
    };

    /** Advances the fragments and the cover, and redraws the wall's mosaic. */
    private cycle(dt: number, now: number) {
        if (!this.items.length) return;
        const phase = this.clock % CYCLE.period;
        const show = this.items[Math.floor(this.clock / CYCLE.period) % this.items.length];
        const half = (WALL.cols - 1) / 2;
        const into = phase - CYCLE.fragments;
        for (const k of this.cells) {
            if (dt) {
                k.next -= dt;
                if (k.next <= 0) {
                    const on = k.target < 0.5 && this.rnd() < 0.85;
                    if (on) this.content(k);
                    k.target = on ? 1 : 0;
                    k.next = on
                        ? CYCLE.on + this.rnd() * CYCLE.onSpread
                        : CYCLE.off + this.rnd() * CYCLE.offSpread;
                }
                k.a += (k.target - k.a) * min(1, dt / 700);
            }
            // The assembly runs from the back of the room out to the entrance; the scatter is
            // random.
            const fromBack = abs(k.c - half) / half;
            k.mix =
                into < 0
                    ? 0
                    : into < CYCLE.hold
                      ? clip((into - fromBack * CYCLE.sweep - k.r * CYCLE.rowDelay) / CYCLE.cellIn)
                      : 1 -
                        clip((into - CYCLE.hold - k.scatter * CYCLE.scatterSpread) / CYCLE.cellOut);
        }
        const title = clip(
            min(into - CYCLE.titleIn, CYCLE.titleOut - into) / CYCLE.titleFade + 0.5
        );
        this.on.caption(show.title, show.tex ? smooth(title) : 0);
        this.drawMosaic(show, now);
        if (now - this.probedAt > 120 || this.still) this.sample(now);
    }

    private drawMosaic(show: Item, now: number) {
        const m = this.pen;
        m.globalCompositeOperation = 'source-over';
        m.globalAlpha = 1;
        m.fillStyle = '#0a0a0c';
        m.fillRect(0, 0, TW, TH);
        for (const k of this.cells) {
            const x = k.c * CW;
            const y = k.r * CH;
            const frag = (1 - k.mix) * k.a;
            if (frag > 0.01 && k.blob) {
                // Soft colour tiles, drifting in hue.
                for (const b of k.blob) {
                    const cx = x + CW * b.ox;
                    const cy = y + CH * b.oy;
                    const hue = (k.hue + b.shift + sin(now * b.speed + b.phase) * 24 + 360) % 360;
                    const g = m.createRadialGradient(cx, cy, CW * 0.04, cx, cy, CW * b.outer);
                    g.addColorStop(0, `hsla(${hue},58%,56%,${min(0.85, frag) * b.k})`);
                    g.addColorStop(1, `hsla(${(hue + 36) % 360},52%,40%,0)`);
                    m.globalAlpha = 1;
                    m.fillStyle = g;
                    m.fillRect(x, y, CW, CH);
                }
            } else if (frag > 0.01 && k.source) {
                const tex = this.items[k.source.item]?.tex;
                if (tex) {
                    m.globalAlpha = frag;
                    m.drawImage(tex, k.source.c * CW, k.source.r * CH, CW, CH, x, y, CW, CH);
                }
            }
            if (k.mix > 0.01 && show.tex) {
                m.globalAlpha = k.mix;
                m.drawImage(show.tex, x, y, CW, CH, x, y, CW, CH);
            }
        }
        m.globalCompositeOperation = 'saturation';
        m.globalAlpha = LIGHT.desaturate;
        m.fillStyle = '#808080';
        m.fillRect(0, 0, TW, TH);
        m.globalCompositeOperation = 'source-over';
        // Bezels: the wall is 64 screens.
        m.globalAlpha = 1;
        m.fillStyle = '#050506';
        for (let c = 0; c <= WALL.cols; c++) m.fillRect(c * CW - 3, 0, 6, TH);
        for (let r = 0; r <= WALL.rows; r++) m.fillRect(0, r * CH - 2, TW, 4);
    }

    /** The floor's colours: each screen column's light, greyed, and the wall's average. */
    private sample(now: number) {
        this.probedAt = now;
        try {
            this.probePen.drawImage(this.mosaic, 0, 0, TW, TH, 0, 0, WALL.cols, WALL.rows);
            const d = this.probePen.getImageData(0, 0, WALL.cols, WALL.rows).data;
            const all = [0, 0, 0];
            this.pools = Array.from({ length: WALL.cols }, (_, c) => {
                // The lower screens light the floor most.
                const rgb = [0, 1, 2].map(
                    (j) =>
                        d[(2 * WALL.cols + c) * 4 + j] * 0.4 + d[(3 * WALL.cols + c) * 4 + j] * 0.6
                );
                const l = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
                rgb.forEach((v, j) => (all[j] += v / WALL.cols));
                return rgb.map((v) => round(l + (v - l) * LIGHT.floorColour)).join(',');
            });
            const lamp = all.map(round).join(',');
            if (lamp !== this.lamp) {
                this.lamp = lamp;
                this.on.wash(lamp);
            }
        } catch {
            // A cross-origin image without CORS cannot be read; the floor keeps its last light.
        }
    }

    private paint() {
        const stage = this.stage;
        const w = stage.clientWidth;
        const h = stage.clientHeight;
        if (!w || !h || !this.items.length) return;
        const dpr = min(DPR_CAP, devicePixelRatio || 1);
        const wd = round(w * dpr);
        const ht = round(h * dpr);
        if (stage.width !== wd || stage.height !== ht) {
            stage.width = wd;
            stage.height = ht;
        }
        const c = context(stage, { alpha: false });
        c.setTransform(dpr, 0, 0, dpr, 0, 0);

        // The camera: the orbit, eased towards the entrance while leaving.
        const e = this.move;
        const pose = this.leaving?.from ?? this.pose;
        const yaw = pose[0] * (1 - e);
        const elevation = pose[1] + (LEAVE.elevation - pose[1]) * e;
        const zoom = pose[2] + (1 - pose[2]) * e;
        const D = COMPOSITION.distance - LEAVE.approach * e;

        // Fit the model at rest between the bar and the caption, and centre it there.
        const top = this.bounds.top + COMPOSITION.margin;
        const bottom = (this.bounds.bottom || h) - COMPOSITION.margin;
        const box = REST_BOX;
        const fit = min(
            (w * COMPOSITION.fitWidth) / (box.right - box.left),
            ((bottom - top) * COMPOSITION.fitHeight) / (box.bottom - box.top)
        );
        const left = w * 0.5;
        const restMid = (top + bottom) / 2 - ((box.top + box.bottom) / 2) * fit;
        this.on.frame({
            x: left + box.left * fit,
            y: restMid + box.top * fit,
            w: (box.right - box.left) * fit,
            h: (box.bottom - box.top) * fit
        });
        const F = zoom * fit;
        const co = cos(elevation);
        const si = sin(elevation);
        const project =
            (mid: number) =>
            (x: number, y: number, z: number): [number, number] => {
                const s = F / max(0.08, D + z * co - y * si);
                return [left + x * s, mid + (-y * co - z * si) * s];
            };
        // While leaving, the entrance holds its place on screen as the camera nears it.
        const doorAtRest = restMid + unitAtRest(...DOOR)[1] * fit;
        const mid = restMid + (doorAtRest - project(0)(...DOOR)[1] - restMid) * e;
        const P = project(mid);
        const at = (t: number, y: number, r = 1) => {
            const [x, z] = ringAt(t, yaw, r);
            return P(x, y, z);
        };
        const trace = (t0: number, t1: number, y: number, r = 1, n = 88) => {
            for (let i = 0; i <= n; i++) {
                const q = at(t0 + ((t1 - t0) * i) / n, y, r);
                c.lineTo(q[0], q[1]);
            }
        };
        const rim = (t0: number, t1: number, y: number, r: number, ink: string, s: number) => {
            c.beginPath();
            trace(t0, t1, y, r);
            c.strokeStyle = ink;
            c.lineWidth = s;
            c.stroke();
        };
        const band = (t0: number, t1: number, y0: number, y1: number, r = 1) => {
            c.beginPath();
            trace(t0, t1, y0, r);
            trace(t1, t0, y1, r);
            c.closePath();
        };
        // The inside of the ring shows between its silhouettes.
        const end = acos(clip(-co / D, -1, 1));
        const toT = (a: number) => (a - yaw) / (A / 2);
        const tLo = max(-1, toT(-end));
        const tHi = min(1, toT(end));
        const rx = F / D;
        const centre = P(0, 0, 0);

        // The dark room, its faint warm glow and the matte floor.
        c.fillStyle = LIGHT.room;
        c.fillRect(0, 0, w + 1, h + 1);
        glow(c, left, centre[1], w * 0.62, h * 0.6, LIGHT.ambientTint, LIGHT.ambient);
        const ground = P(0, -H, 0);
        c.save();
        c.translate(ground[0], ground[1]);
        c.scale(rx * 1.9, rx * 1.9 * max(0.2, si));
        const floor = c.createRadialGradient(0, 0, 0, 0, 0, 1);
        floor.addColorStop(0, LIGHT.floor);
        floor.addColorStop(0.7, LIGHT.floor);
        floor.addColorStop(1, `${LIGHT.floor}00`);
        c.fillStyle = floor;
        c.fillRect(-1, -1, 2, 2);
        c.restore();

        // Each screen's light pools on the floor beneath it, and spills out of the entrance.
        c.save();
        c.globalCompositeOperation = 'lighter';
        const spill = P(0, -H, -1.25);
        const flat = max(0.22, si);
        glow(c, spill[0], spill[1], rx * 0.5, rx * 0.5 * flat, this.lamp, LIGHT.spill);
        // The pools stay on the floor inside the ring.
        c.beginPath();
        for (let i = 0; i <= 96; i++) c.lineTo(...P(sin((i * tau) / 96), -H, cos((i * tau) / 96)));
        c.closePath();
        c.clip();
        const size = rx * LIGHT.poolSize;
        for (let k = 0; k < WALL.cols; k++) {
            const [x, z] = ringAt(-1 + (2 * k + 1) / WALL.cols, yaw, LIGHT.poolReach);
            const p = P(x, -H, z);
            const near = D / max(0.08, D + z * co + H * si);
            glow(c, p[0], p[1], size * near, size * near * flat, this.pools[k], LIGHT.pool);
        }
        c.restore();

        // The screens.
        const cols = Math.ceil(min(520, max(140, rx * 0.96)));
        const ts = Array.from({ length: cols + 1 }, (_, j) => tLo + ((tHi - tLo) * j) / cols);
        c.save();
        band(tLo, tHi, H, -H);
        c.clip();
        c.fillStyle = '#0a0a0c';
        c.fillRect(0, 0, w, h);
        for (let k = 0; k < cols; k++) {
            const a = ts[k];
            const b = ts[k + 1];
            const m = (a + b) * 0.5;
            const l = at(a, 0);
            const r = at(b, 0);
            const up = at(m, H);
            const down = at(m, -H);
            const dx = r[0] - l[0];
            const dy = r[1] - l[1];
            if (dx < 0.03 || r[0] < -40 || l[0] > w + 40) continue;
            const extra = min(1.8 / dx, 0.9);
            const sourceWidth = ((TW * (b - a)) / 2) * (1 + extra);
            c.setTransform(
                dpr * dx,
                dpr * dy,
                dpr * (down[0] - up[0]),
                dpr * (down[1] - up[1]),
                dpr * up[0],
                dpr * up[1]
            );
            c.drawImage(
                this.mosaic,
                clip(((m + 1) / 2) * TW - sourceWidth * 0.5, 0, TW - sourceWidth),
                0,
                sourceWidth,
                TH,
                -0.5 - extra * 0.5,
                -0.012,
                1 + extra,
                1.024
            );
        }
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        const v = LIGHT.vignette;
        c.fillStyle = grad(
            c.createLinearGradient(left - rx, 0, left + rx, 0),
            `rgba(0,0,0,${v})`,
            `rgba(0,0,0,${v * 0.2})`,
            'rgba(0,0,0,0)',
            `rgba(0,0,0,${v * 0.2})`,
            `rgba(0,0,0,${v})`
        );
        c.fillRect(0, 0, w, h);
        c.restore();
        rim(tLo, tHi, H, 1, LIGHT.rim, 1.4);
        rim(tLo, tHi, -H, 1, '#000000', 2);

        // The shell: matte and dark outside, a thin rim on top, and the ends of the wall.
        const endFace = (s: number) => {
            c.beginPath();
            for (const pt of [at(s, H), at(s, -H), at(s, -H, R1), at(s, H, R1)]) c.lineTo(...pt);
            c.closePath();
            c.fillStyle = LIGHT.endFace;
            c.fill();
        };
        for (const sign of [-1, 1]) {
            if (abs((sign * A) / 2 + yaw) < end) {
                endFace(sign);
                continue;
            }
            const ta = toT(sign * end);
            band(ta, sign, H, -H, R1);
            c.fillStyle = LIGHT.shell;
            c.fill();
            c.beginPath();
            trace(ta, sign, H, R1);
            trace(sign, ta, H);
            c.closePath();
            c.fillStyle = LIGHT.rim;
            c.fill();
            rim(ta, sign, -H, R1, '#000000', 1.5);
            endFace(sign);
        }
    }
}
