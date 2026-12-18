import type { Document } from 'mongodb';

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
 * Moves each slide's background-style layer into its one background. A slide that already runs a
 * screen program keeps it; a hidden style layer is dropped. Rewritten slides lose their canvas
 * checkpoint, so the canvas reseeds from the migrated layers.
 */
export function migrateSlideBackgrounds(slide: Row): { slide: Row; changed: boolean } {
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

export function migrateCommitV3ToV4(doc: Document): Document {
    const slides = doc.content?.slides;
    if (!Array.isArray(slides)) return doc;
    const changed = new Set<string>();
    const next = slides.map((slide: Row) => {
        const result = migrateSlideBackgrounds(slide);
        if (result.changed && typeof slide.id === 'string') changed.add(slide.id);
        return result.slide;
    });
    if (!changed.size) return doc;
    const checkpoints = Array.isArray(doc.canvasCheckpoints)
        ? (doc.canvasCheckpoints as { slideId: string }[]).filter((c) => !changed.has(c.slideId))
        : undefined;
    return {
        ...doc,
        content: { ...doc.content, slides: next },
        ...(checkpoints ? { canvasCheckpoints: checkpoints } : {})
    };
}
