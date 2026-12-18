import type { Db, Document } from 'mongodb';

type Row = Record<string, unknown>;

const STYLES = ['solid', 'waves', 'particle', 'i-pattern'] as const;
type Style = (typeof STYLES)[number];
const text = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : fallback;
const number = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value)
        ? Math.min(max, Math.max(min, value))
        : fallback;

/**
 * The built-in background a retired background-style layer described (decision 88). The defaults
 * are the ones that layer kind used.
 */
export function backgroundFromLayer(layer: Row) {
    return {
        kind: 'builtin' as const,
        style: STYLES.includes(layer.backgroundType as Style)
            ? (layer.backgroundType as Style)
            : 'i-pattern',
        backgroundColor: text(layer.backgroundColor, '#0a0a14'),
        atmosphereColor: text(layer.atmosphereColor, '#1a1a3a'),
        motifColor1: text(layer.motifColor1, '#2a1a4a'),
        motifColor2: text(layer.motifColor2, '#0a2a3a'),
        noiseSeed: Math.round(number(layer.noiseSeed, 0, 0, 9999)),
        speedFactor: number(layer.speedFactor, 1, 0, 20)
    };
}

/**
 * Moves a slide's background-style layer into its one background. A slide that already runs a
 * screen program keeps it; a hidden style layer is dropped.
 */
export function moveSlideBackground(slide: Row): { slide: Row; changed: boolean } {
    const layers = Array.isArray(slide.layers) ? (slide.layers as Row[]) : [];
    const styles = layers.filter((layer) => layer?.type === 'background');
    if (!styles.length) return { slide, changed: false };
    const shown = styles.find((layer) => (layer.config as Row | undefined)?.visible !== false);
    return {
        slide: {
            ...slide,
            layers: layers.filter((layer) => layer?.type !== 'background'),
            ...(slide.program || !shown ? {} : { program: backgroundFromLayer(shown) })
        },
        changed: true
    };
}

/**
 * The stored update that moves a commit's background-style layers into slide backgrounds, or null
 * when it has none. A rewritten working copy drops the canvas checkpoints of the slides it changed
 * and its undo history, so its canvas reseeds from the moved layers.
 */
export function moveCommitBackgrounds(doc: Document) {
    const slides = doc.content?.slides;
    if (!Array.isArray(slides)) return null;
    const changed = new Set<string>();
    const next = slides.map((slide: Row) => {
        const result = moveSlideBackground(slide);
        if (result.changed) changed.add(String(slide.id));
        return result.slide;
    });
    if (!changed.size) return null;
    const $set: Document = { 'content.slides': next };
    if (Array.isArray(doc.canvasCheckpoints))
        $set.canvasCheckpoints = (doc.canvasCheckpoints as { slideId: string }[]).filter(
            (checkpoint) => !changed.has(checkpoint.slideId)
        );
    return {
        slides: changed.size,
        update: {
            $set,
            ...(doc.canvasHistory !== undefined ? { $unset: { canvasHistory: '' } } : {})
        }
    };
}

export type MovedBackgrounds = {
    id: string;
    projectId: string;
    workingCopy: boolean;
    slides: number;
};

/**
 * The one-off move for decision 88, run by `apps/web/tools/move-slide-backgrounds.ts`: every stored
 * commit with background-style layers gets them as slide backgrounds instead. Readers accept only
 * the moved format. Dry run unless `apply`; repeating it finds nothing left to move.
 */
export async function moveStoredBackgrounds(db: Db, apply: boolean): Promise<MovedBackgrounds[]> {
    const commits = db.collection('commits');
    const rows = await commits.find({ 'content.slides.layers.type': 'background' }).toArray();
    const moved: MovedBackgrounds[] = [];
    for (const row of rows) {
        const plan = moveCommitBackgrounds(row);
        if (!plan) continue;
        // Only while the slides are as read, so an edit in between is not overwritten.
        if (apply) {
            const result = await commits.updateOne(
                { _id: row._id, 'content.slides': row.content.slides },
                plan.update
            );
            if (!result.modifiedCount) continue;
        }
        moved.push({
            id: String(row._id),
            projectId: String(row.projectId),
            workingCopy: row.isMutableHead === true,
            slides: plan.slides
        });
    }
    return moved;
}
