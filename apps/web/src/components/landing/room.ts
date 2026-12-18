/**
 * The landing room (decision 80): the design kit's warm lit room, drawn on one 2D canvas. The
 * Observatory wall stands on its floor with reflected light and a brushed-metal shell, background
 * waves drift behind it, the camera orbits by drag, pinch, wheel and keys and drifts back after a
 * few seconds, and the wall cross-fades between published release covers.
 *
 * Covers are assembled from each published project's hero images, laid across the whole wall
 * (GAL-71 until full-wall stills exist); the kit's panoramas stand in, under the project's title,
 * where a project has none, and alone when nothing is published.
 * The colours here are the room's artwork, as supplied by the kit; the page itself follows the
 * theme tokens (the floor takes the theme's background).
 */

import lunarOrbit from './art/lunar-orbit.jpg';
import oceanCurrents from './art/ocean-currents.jpg';
import solarTerrain from './art/solar-terrain.jpg';

export interface RoomCover {
    title: string;
    /** Image URLs laid side by side across the wall; empty for a panorama under the title. */
    images: string[];
}

interface Item {
    title: string;
    tex: HTMLCanvasElement | null;
    reflection: HTMLCanvasElement | null;
    tone: number[];
}

type Pose = [number, number, number];

// The Data Observatory: 16 × 4 screens of 1920 × 1080 on a 313° ring.
const WALL = { cols: 16, rows: 4, w: 1920, h: 1080, arc: 313 };

const { sin, cos, pow, abs, acos, max, min, round, PI: pi } = Math;
const tau = pi * 2;
const clip = (x: number, a = 0, b = 1) => max(a, min(b, x));
const ratio = (WALL.cols * WALL.w) / (WALL.rows * WALL.h);
const A = (WALL.arc * pi) / 180;
const H = A / ratio / 2;
const ringAt = (t: number, yaw: number, r: number): [number, number] => [
    r * sin((t * A) / 2 + yaw),
    r * cos((t * A) / 2 + yaw)
];

const TW = 3072;
const TH = round(TW / ratio);
const WARM = [228, 138, 88];
// Tones are the kit's lamp weighting, measured once from each panorama.
const PANORAMAS = [
    { src: solarTerrain, tone: [255, 160, 114] },
    { src: oceanCurrents, tone: [72, 233, 255] },
    { src: lunarOrbit, tone: [166, 121, 255] }
];
// Timings in seconds; strength and bounce are percentages (the kit's defaults).
const OPTION = { hold: 3, seconds: 3, period: 24, bounce: 108, strength: 85, sweep: 22 };
const ORIGIN: Pose = [0, 0.338, 1];
const FALLOFF = Array.from(
    { length: 33 },
    (_, i) => 0.29 * Math.exp((-i * i) / 32) + 0.71 * Math.exp((-i * i) / 232)
);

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
function glow(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    rgb: string,
    opacity: number
) {
    c.save();
    c.translate(x, y);
    c.scale(w, h);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${rgb},${opacity})`);
    g.addColorStop(0.55, `rgba(${rgb},${opacity * 0.38})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
}
function toneOf(small: HTMLCanvasElement) {
    try {
        const px = context(small).getImageData(0, 0, small.width, small.height).data;
        const out = [0, 0, 0];
        for (let i = 0; i < px.length; i += 4) {
            const a = max(px[i], px[i + 1], px[i + 2]);
            const wgt = pow(a * (a - min(px[i], px[i + 1], px[i + 2])), 2);
            for (let k = 0; k < 3; k++) out[k] += wgt * px[i + k];
        }
        const top = max(...out);
        return top ? out.map((x) => round((x * 255) / top)) : WARM;
    } catch {
        // A cross-origin image without CORS cannot be read; the lamp stays warm.
        return WARM;
    }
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

export interface RoomState {
    dark: boolean;
    play: boolean;
    waves: boolean;
}

export class Room {
    private readonly stage: HTMLCanvasElement;
    private readonly onCaption: (title: string, opacity: number) => void;
    private readonly onWash: (rgb: string) => void;
    private items: Item[] = [];
    private state: RoomState;
    private dirty = true;
    private seconds = 0;
    private elapsed = 0;
    private phase = 0;
    private delay = 0;
    private last = 0;
    private raf = 0;
    private flight = 0;
    private flightStart = 0;
    private onArrive: (() => void) | null = null;
    private pose: Pose = [...ORIGIN];
    private base: Pose = [...ORIGIN];
    private from = 0;
    private to = 0;
    private blend = 0;
    private lamp = '';
    private shown = -1;
    private buffer: HTMLCanvasElement | null = null;
    private readonly haze = canvas(240, 144);
    private readonly hazePen = context(this.haze);
    private readonly hazePixels = this.hazePen.createImageData(240, 144);
    private generation = 0;
    gesturing = false;

    constructor(
        stage: HTMLCanvasElement,
        state: RoomState,
        onCaption: (title: string, opacity: number) => void,
        onWash: (rgb: string) => void
    ) {
        this.stage = stage;
        this.state = state;
        this.onCaption = onCaption;
        this.onWash = onWash;
        this.raf = requestAnimationFrame(this.frame);
    }

    destroy() {
        cancelAnimationFrame(this.raf);
        this.generation++;
    }

    set(state: Partial<RoomState>) {
        if (state.play !== undefined && state.play !== this.state.play) this.hold(0);
        this.state = { ...this.state, ...state };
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
        this.items = list.map((cover) => ({
            title: cover.title,
            tex: null,
            reflection: null,
            tone: WARM
        }));
        this.from = 0;
        this.to = 1 % this.items.length;
        this.blend = 0;
        this.elapsed = 0;
        this.shown = -1;
        let spare = 0;
        list.forEach((cover, index) => {
            const pano = cover.images.length ? null : PANORAMAS[spare++ % PANORAMAS.length];
            const sources = pano ? [pano.src] : cover.images;
            void Promise.all(sources.map(load)).then((images) => {
                if (generation !== this.generation) return;
                const loaded = images.filter((img): img is HTMLImageElement => img !== null);
                if (!loaded.length) return;
                this.ready(this.items[index], loaded, pano?.tone);
            });
        });
        this.dirty = true;
    }

    private ready(item: Item, images: HTMLImageElement[], panoTone?: number[]) {
        const tex = canvas(TW, TH);
        const c = context(tex);
        if (panoTone) {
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
        const blur = canvas(20, 6);
        const b = context(blur, { willReadFrequently: true });
        b.imageSmoothingQuality = 'high';
        b.drawImage(tex, 0, 0, 20, 6);
        const reflection = canvas(160, 64);
        const rc = context(reflection);
        rc.drawImage(blur, 0, 0, 160, 64);
        rc.globalCompositeOperation = 'destination-in';
        glow(rc, 80, 32, 80, 32, '255,255,255', 1);
        Object.assign(item, { tex, reflection, tone: panoTone ?? toneOf(blur) });
        this.dirty = true;
    }

    /** Holds the camera where it is for a few seconds before it drifts back and sweeps again. */
    hold(time = 6) {
        this.base = [...this.pose];
        this.phase = 0;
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
        this.setCamera(...ORIGIN);
    }

    /** Flies into the room, then calls back. Returns false when motion is off (go at once). */
    fly(onArrive: () => void) {
        if (!this.state.play) return false;
        this.onArrive = onArrive;
        this.flightStart = performance.now();
        return true;
    }

    cancelFlight() {
        this.onArrive = null;
        this.flight = 0;
        this.hold(0);
    }

    private readonly frame = (now: number) => {
        this.raf = requestAnimationFrame(this.frame);
        if (document.hidden) {
            this.last = now;
            return;
        }
        if (now - this.last < (this.gesturing || this.onArrive ? 15 : 32) && !this.dirty) return;
        const dt = min(0.2, (now - this.last) / 1000);
        this.last = now;
        if (this.onArrive) {
            const k = clip((now - this.flightStart) / 900);
            this.flight = k * k * (3 - 2 * k);
            this.paint();
            if (k >= 1) {
                const arrive = this.onArrive;
                this.onArrive = null;
                arrive();
            }
            return;
        }
        if (this.state.play && !this.gesturing) {
            this.elapsed += dt;
            if (this.state.waves) {
                this.seconds += dt;
                this.dirty = true;
            }
            if (this.elapsed >= OPTION.hold + OPTION.seconds) {
                this.elapsed = 0;
                this.from = this.to;
                this.to = (this.to + 1) % this.items.length;
            }
            const f = clip((this.elapsed - OPTION.hold) / OPTION.seconds);
            this.blend = f * f * (3 - 2 * f);
            if (this.delay > 0) this.delay -= dt;
            else {
                // After the hold, the camera drifts back towards the front of the room.
                const ease = 1 - Math.exp(-dt / 1.6);
                this.base = this.base.map((v, i) => v + (ORIGIN[i] - v) * ease) as Pose;
                this.phase += (dt * tau) / OPTION.period;
                this.pose = [
                    this.base[0] + 0.106 * sin(this.phase),
                    this.base[1] + 0.012 * sin(this.phase * 2),
                    this.base[2]
                ];
            }
            if (this.delay <= 0 || this.blend > 0 || this.elapsed === 0) this.dirty = true;
        }
        if (this.dirty) {
            this.paint();
            this.dirty = false;
        }
    };

    private atmosphere(c: CanvasRenderingContext2D, w: number, h: number, hue: string) {
        if (!this.state.waves) return;
        const dark = this.state.dark;
        const a = (this.seconds * tau) / OPTION.sweep;
        const level = OPTION.strength * 0.01 * (1 - this.flight);
        const sx = w <= 560 ? 0.68 : 1;
        const sy = w <= 560 ? 0.79 : 1;
        c.save();
        c.globalAlpha = level;
        const t1 = 0.16 + 0.28 * sin(a);
        const t2 = 0.86 + 0.18 * cos(a * 1.3);
        glow(
            c,
            w * t1,
            h * (0.31 + 0.15 * sin(a + 0.2)),
            w * 0.61,
            h * 0.52,
            hue,
            dark ? 0.15 : 0.21
        );
        glow(
            c,
            w * t2,
            h * (0.48 + 0.18 * cos(a - 0.2)),
            w * 0.54,
            h * 0.53,
            hue,
            dark ? 0.23 : 0.29
        );
        glow(
            c,
            w * (0.55 + 0.49 * sin(a + 0.86)),
            h * (0.2 + 0.09 * sin(a * 2)),
            w * 0.36,
            h * 0.4,
            dark ? '106,144,226' : '151,181,246',
            dark ? 0.16 : 0.22
        );
        glow(
            c,
            w * (0.54 - 0.46 * sin(a + 0.2)),
            h * (0.79 + 0.06 * cos(a)),
            w * 0.56,
            h * 0.25,
            hue,
            dark ? 0.095 : 0.14
        );
        const colour = dark
            ? hue
            : hue
                  .split(',')
                  .map((v) => round(+v * 0.74))
                  .join(',');
        const cool = dark ? '155,193,255' : '88,124,184';
        const band = (x: number, f: number, i: number) => {
            const k = x * tau * sx;
            const n = i ? 0.8 : 1;
            const line = i
                ? 0.456 + 0.121 * cos(k * 0.88 + a * 1.23) + 0.052 * sin(2.04 * k - a)
                : 0.406 +
                  0.13 * sin(k * 0.94 - a * 0.86 - 0.53) +
                  0.085 * sin(k * 1.75 + a * 0.83 + 0.7);
            const width = 0.066 + 0.044 * cos(k * 1.59 + a * n) + 0.03 * sin(k * 2.5 - a * 1.5);
            return (
                h *
                (0.416 +
                    sy *
                        (line -
                            0.416 +
                            f * width +
                            0.029 * f * f * sin(1.6 * k + a + 0.91 * i) +
                            0.016 * f * sin(3 * k - 1.75 * a)))
            );
        };
        const N = 68;
        c.lineJoin = 'round';
        for (const i of [1, 0]) {
            const ink = i ? cool : colour;
            const tint = (alpha: number) => `rgba(${ink},${alpha})`;
            const fade = c.createLinearGradient(0, 0, w, 0);
            fade.addColorStop(0, tint(i ? 0.52 : 0.98));
            fade.addColorStop(0.19, tint(0.34));
            fade.addColorStop(0.32, tint(0));
            fade.addColorStop(0.68, tint(0));
            fade.addColorStop(0.81, tint(0.45));
            fade.addColorStop(1, tint(i ? 0.82 : 1));
            c.strokeStyle = fade;
            const path = (f: number) => {
                c.beginPath();
                for (let j = -1; j <= N + 1; j++) c.lineTo((j * w) / N, band(j / N, f, i));
            };
            const data = this.hazePixels.data;
            const [red, green, blue] = ink.split(',').map(Number);
            data.fill(0);
            for (let x = 0; x < 240; x++) {
                const u = (x + 0.5) / 240;
                const center = (band(u, 0, i) * 144) / h;
                const strength = clip((abs(u - 0.5) - 0.14) * 2.9) * (i ? 28 : 46);
                if (!strength) continue;
                const lo = max(0, Math.floor(center - 32));
                const hi = min(144, Math.ceil(center + 32));
                for (let y = lo; y < hi; y++) {
                    const r = abs(y + 0.5 - center) / sy;
                    const j = Math.floor(r);
                    if (j >= 32) continue;
                    const k = (y * 240 + x) * 4;
                    data[k] = red;
                    data[k + 1] = green;
                    data[k + 2] = blue;
                    data[k + 3] = strength * (FALLOFF[j] + (r - j) * (FALLOFF[j + 1] - FALLOFF[j]));
                }
            }
            this.hazePen.putImageData(this.hazePixels, 0, 0);
            c.globalAlpha = level;
            c.drawImage(this.haze, 0, 0, w, h);
            for (let k = 0; k < 21; k++) {
                const f = k / 20;
                path((i ? -1 : 1) * (f * f * 1.37 - 0.09));
                c.globalAlpha = level * ((1 - f) * 0.116 + 0.014) * (i ? 0.73 : 1);
                c.lineWidth = k % 7 === 0 ? 1.1 : 0.61;
                c.stroke();
            }
            path(-0.088 * (i ? -1 : 1));
            c.lineWidth = 0.84;
            c.globalAlpha = level * (i ? 0.14 : 0.31);
            c.stroke();
        }
        c.restore();
    }

    private paint() {
        const stage = this.stage;
        const w = stage.clientWidth;
        const h = stage.clientHeight;
        if (!w || !h || !this.items.length) return;
        const dark = this.state.dark;
        const dpr = min(2, max(1.4, devicePixelRatio));
        const wd = round(w * dpr);
        const ht = round(h * dpr);
        if (stage.width !== wd || stage.height !== ht) {
            stage.width = wd;
            stage.height = ht;
        }
        const c = context(stage, { alpha: false });
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        const phone = w <= 560;
        const flight = this.flight;
        const fac = 1 - flight;
        const yaw = this.pose[0] * fac;
        const elevation = this.pose[1] * fac + 0.045 * flight;
        const zoom = this.pose[2] * fac + flight;
        const left = w * 0.5;
        const top = phone ? 40 : clip(w * 0.04, 32, h * 0.1);
        // Below the wall: the title and the button (about 150 px with their margin).
        const usable = h - top - (phone ? 150 : 172);
        const co = cos(elevation);
        const si = sin(elevation);
        const D = 5.75 - 4.43 * flight;
        const radius = min(w * (phone ? 0.438 : 0.337), usable * 0.674);
        const mid = (top + usable * 0.439) * fac + h * 0.5 * flight;
        const F = zoom * radius * 5.75 * (1 + flight * 0.39);
        const P = (x: number, y: number, z: number): [number, number] => {
            const s = F / max(0.08, D + z * co - y * si);
            return [left + x * s, mid + (-y * co - z * si) * s];
        };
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
        const stroke = (ink: string, s: number) => {
            c.strokeStyle = ink;
            c.lineWidth = s;
            c.stroke();
        };
        const rim = (t0: number, t1: number, y: number, r: number, ink: string, s: number) => {
            c.beginPath();
            trace(t0, t1, y, r);
            stroke(ink, s);
        };
        const line = (a: [number, number], b: [number, number], ink: string, s: number) => {
            c.beginPath();
            c.moveTo(...a);
            c.lineTo(...b);
            stroke(ink, s);
        };
        const band = (t0: number, t1: number, y0: number, y1: number, r = 1) => {
            c.beginPath();
            trace(t0, t1, y0, r);
            trace(t1, t0, y1, r);
            c.closePath();
        };
        // The inside of the ring shows between its silhouettes.
        const end = acos(-co / D);
        const toT = (a: number) => (a - yaw) / (A / 2);
        const tLo = max(-1, toT(-end));
        const tHi = min(1, toT(end));

        const from = this.items[this.from];
        const to = this.items[this.to];
        const t = to.tex ? this.blend : 0;
        const tone = (it: Item) => (it.tex ? it.tone : WARM);
        const hue = tone(from)
            .map((x, j) => round(x + (tone(to)[j] - x) * t))
            .join(',');
        if (hue !== this.lamp) {
            this.onWash(hue);
            this.lamp = hue;
        }
        const shown = t < 0.5 ? this.from : this.to;
        if (shown !== this.shown) this.shown = shown;
        this.onCaption(this.items[shown].title, abs(1 - 2 * t));

        const light = OPTION.bounce / 100;
        const glowTint = (x: number, y: number, rx: number, ry: number, intensity: number) =>
            glow(c, x, y, rx, ry, hue, intensity * light);
        c.fillStyle = getComputedStyle(stage).getPropertyValue('--bg').trim() || '#0a0a0a';
        c.fillRect(0, 0, w + 1, h + 1);
        const back = (y: number) => P(0, y, 1);
        const ground = back(-H)[1];
        const rx = F / D;
        const cy = P(0, -H, 0)[1] + 0.04 * rx;
        glow(
            c,
            left,
            mid,
            w * (phone ? 0.95 : 0.69),
            h * 0.73,
            dark ? '119,141,185' : '255,255,255',
            dark ? 0.14 : 1
        );
        glowTint(left, back(H)[1], rx * 1.26, rx * 0.48, dark ? 0.145 : 0.135);
        this.atmosphere(c, w, h, hue);
        glow(c, left, cy + 0.055 * rx, rx * 1.42, rx * (si + 0.36), '0,7,23', dark ? 0.75 : 0.17);
        glow(c, left, cy + 0.067 * rx, rx * 1.15, rx * (si + 0.21), '0,6,21', dark ? 0.68 : 0.115);
        c.save();
        c.lineCap = 'round';
        for (let j = 10; j >= 1; j--)
            rim(-1, 1, -H, 1, `rgba(0,3,14,${0.004 + 0.007 * (10 - j)})`, j * j * rx * 0.0017);
        c.restore();
        glow(
            c,
            left,
            cy,
            rx * 0.98,
            rx * (si + 0.11),
            dark ? '60,64,80' : '255,255,255',
            dark ? 0.21 : 0.42
        );
        glowTint(left, ground + 0.16 * rx, rx * 0.92, rx * 0.61, dark ? 0.46 : 0.33);
        glowTint(left, ground + 0.039 * rx, rx * 0.79, rx * 0.24, dark ? 0.45 : 0.32);
        // The wall's reflected light on the floor.
        c.save();
        c.translate(left, ground);
        c.scale(1, -1);
        const reflect = (it: Item, k: number) => {
            if (!it.reflection) return;
            c.globalAlpha = clip(k * light * (dark ? 0.16 : 0.11));
            c.drawImage(it.reflection, -rx * 0.77, -rx * 0.255, 1.54 * rx, 0.36 * rx);
        };
        reflect(from, 1 - t);
        if (t) reflect(to, t);
        c.restore();

        // The screens.
        const cols = Math.ceil(min(520, max(140, rx * 0.96)));
        const ts = Array.from({ length: cols + 1 }, (_, j) => tLo + ((tHi - tLo) * j) / cols);
        c.save();
        band(tLo, tHi, H, -H);
        c.clip();
        c.fillStyle = '#141524';
        c.fillRect(0, 0, w, h);
        const mapImage = (tex: HTMLCanvasElement) => {
            const mw = tex.width;
            const mh = tex.height;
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
                const vx = down[0] - up[0];
                const vy = down[1] - up[1];
                if (dx < 0.03 || r[0] < -40 || l[0] > w + 40) continue;
                const extra = min(1.8 / dx, 0.9);
                const sourceWidth = ((mw * (b - a)) / 2) * (1 + extra);
                c.setTransform(dpr * dx, dpr * dy, dpr * vx, dpr * vy, dpr * up[0], dpr * up[1]);
                c.drawImage(
                    tex,
                    clip(((m + 1) / 2) * mw - sourceWidth * 0.5, 0, mw - sourceWidth),
                    0,
                    sourceWidth,
                    mh,
                    -0.5 - extra * 0.5,
                    -0.012,
                    1 + extra,
                    1.024
                );
            }
            c.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        if (from.tex && !t) mapImage(from.tex);
        else if (from.tex && to.tex && t) {
            this.buffer ??= canvas(TW / 2, round(TH / 2));
            const q = context(this.buffer);
            q.globalAlpha = 1;
            q.drawImage(from.tex, 0, 0, this.buffer.width, this.buffer.height);
            q.globalAlpha = t;
            q.drawImage(to.tex, 0, 0, this.buffer.width, this.buffer.height);
            q.globalAlpha = 1;
            mapImage(this.buffer);
        }
        c.fillStyle = grad(
            c.createLinearGradient(left - rx, 0, left + rx, 0),
            '#03041699',
            '#0408161f',
            '#03041600',
            '#0408161f',
            '#04071799'
        );
        c.fillRect(0, 0, w, h);
        for (let j = 1; j < WALL.rows; j++)
            rim(tLo, tHi, H - (2 * H * j) / WALL.rows, 1, '#08092158', 0.75);
        for (let j = 0; j <= WALL.cols; j++) {
            const s = -1 + (2 * j) / WALL.cols;
            if (s > tLo && s < tHi) line(at(s, H), at(s, -H), '#05071273', 0.8);
        }
        c.restore();
        rim(tLo, tHi, H, 1, dark ? '#9698a5' : '#737682', 1.8);
        rim(tLo, tHi, H - 0.004, 1, '#0b0c17', 1.25);
        rim(tLo, tHi, -H, 1, '#0a0c12', 2.65);
        rim(tLo, tHi, -H - 0.006, 1, dark ? '#515263' : '#80818c', 0.75);

        // The shell: brushed metal outside, a lit top edge, and the ends of the wall.
        const R1 = 1.012;
        const metal = dark
            ? ['#191c26', '#434852', '#2b2e3a', '#1b1d27', '#10121a', '#22242b']
            : ['#9097a4', '#d6dbe4', '#f6f7fa', '#e0e3ea', '#c1c6d0', '#a4acb9'];
        const endFace = (s: number) => {
            c.beginPath();
            for (const pt of [at(s, H), at(s, -H), at(s, -H, R1), at(s, H, R1)]) c.lineTo(...pt);
            c.closePath();
            c.fillStyle = dark ? '#525662' : '#888f9e';
            c.fill();
            line(at(s, H, R1), at(s, -H, R1), dark ? '#888997' : '#f8faff', 1.1);
        };
        const cap = (t0: number, t1: number) => {
            c.beginPath();
            trace(t0, t1, H, R1);
            trace(t1, t0, H);
            c.closePath();
            c.fillStyle = dark ? '#767988' : '#f7f8fd';
            c.fill();
            rim(t0, t1, H, R1, dark ? '#acb0bc' : '#ffffff', 0.8);
        };
        for (const sign of [-1, 1]) {
            const a = sign * end;
            const b = (sign * A) / 2 + yaw;
            if (abs(b) < end) {
                endFace(sign);
                continue;
            }
            const ta = toT(a);
            const tb = sign;
            c.save();
            band(ta, tb, H, -H, R1);
            c.clip();
            c.fillStyle = grad(c.createLinearGradient(at(ta, 0)[0], 0, at(tb, 0)[0], 0), ...metal);
            c.fillRect(0, 0, w, h);
            c.fillStyle = grad(
                c.createLinearGradient(0, at(ta, H)[1], 0, at(tb, -H)[1]),
                '#ffffff35',
                '#ffffff00',
                '#080b2047'
            );
            c.fillRect(0, 0, w, h);
            for (let j = 0; j <= 154; j++) {
                const k = a + ((sign * j) / 154) * 1.64;
                if (abs(k) > abs(b)) break;
                line(at(toT(k), H, R1), at(toT(k), -H, R1), dark ? '#0505165f' : '#07152d2a', 0.76);
            }
            for (let j = 1; j <= WALL.cols; j++) {
                const k = b - (sign * j * A) / WALL.cols;
                if (abs(k) < end) break;
                line(at(toT(k), H, R1), at(toT(k), -H, R1), '#0c0f234a', 1.1);
            }
            glowTint(...at(tb, H, R1), rx * 0.45, rx * 0.19, dark ? 0.31 : 0.23);
            c.restore();
            cap(ta, tb);
            rim(ta, tb, -H + 0.009, R1, '#0a0d1938', 2.5);
            rim(ta, tb, -H, R1, dark ? '#363a48' : '#a4a8b0', 0.8);
            endFace(sign);
        }
    }
}
