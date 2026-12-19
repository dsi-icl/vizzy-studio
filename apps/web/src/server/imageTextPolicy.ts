// OCR is optional. These limits apply independently of the installation's tile thresholds.
export const ocrLimits = {
    bytes: 10 * 1024 * 1024,
    pixels: 12_000_000,
    edge: 5120,
    outputEdge: 2000
} as const;

// Shown on the Processing page when neither the original nor a stored variant fits the limits.
export const tooLargeReason = 'Too large to read text from';

export function imageFile(name: unknown): name is string {
    return (
        typeof name === 'string' && /^[a-z0-9_-][\w.-]*\.(?:png|jpe?g|webp|tiff?|avif)$/i.test(name)
    );
}

export type OcrAsset = {
    _id?: unknown;
    url?: unknown;
    sizes?: unknown;
    mimeType?: string | null;
    deepZoom?: unknown;
    deepZoomJobId?: unknown;
    hidden?: boolean;
    deletedAt?: unknown;
    mediaProcessing?: unknown;
};

// Any visible standard image is read, from the original or from one of its stored variants.
export function ocrEligible<T extends OcrAsset>(asset: T): asset is T & { url: string } {
    if (
        asset.deepZoom != null ||
        asset.deepZoomJobId != null ||
        asset.hidden ||
        asset.deletedAt != null
    )
        return false;
    if (asset.mimeType && !asset.mimeType.startsWith('image/')) return false;
    return imageFile(asset.url);
}

// The original, then the WebP variants the media worker stored beside it, widest first.
// Names derive from the asset's own file and recorded widths only, never from a request.
export function ocrFiles(asset: OcrAsset): string[] {
    if (!ocrEligible(asset)) return [];
    const base = asset.url.replace(/\.[^.]+$/, '');
    const widths = Array.isArray(asset.sizes)
        ? asset.sizes.filter((w): w is number => Number.isSafeInteger(w) && w > 0)
        : [];
    const variants = [...new Set(widths)].sort((a, b) => b - a).map((w) => `${base}_${w}.webp`);
    return [asset.url, ...variants.filter((file) => imageFile(file) && file !== asset.url)];
}
export function ocrReadable(asset: OcrAsset, file: unknown) {
    return typeof file === 'string' && ocrFiles(asset).includes(file);
}

// Oriented dimensions as the decoder reports them. A file over the byte limit is only
// measured by its size and is never opened.
export type OcrMeasure = {
    bytes: number;
    width?: number;
    height?: number;
    pages?: number;
    format?: string;
    compression?: string;
};
export type OcrChoice = { file: string } | { skip: string } | { pending: true };

export function fitsOcr(m: OcrMeasure | null) {
    if (!m?.width || !m.height) return false;
    return (
        m.bytes <= ocrLimits.bytes &&
        m.width <= ocrLimits.edge &&
        m.height <= ocrLimits.edge &&
        m.width * m.height <= ocrLimits.pixels &&
        (m.pages ?? 1) === 1 &&
        (['jpeg', 'png', 'webp', 'tiff'].includes(m.format ?? '') ||
            (m.format === 'heif' && m.compression === 'av1'))
    );
}

// One rule picks what OCR reads: the original when it fits, otherwise the largest stored
// variant that fits. Files are measured lazily, in that order, and a missing variant is
// passed over. While the media worker is still writing variants the image waits instead.
export async function ocrSource(
    asset: OcrAsset,
    measure: (file: string) => Promise<OcrMeasure | null>
): Promise<OcrChoice> {
    for (const file of ocrFiles(asset)) if (fitsOcr(await measure(file))) return { file };
    if (asset.mediaProcessing) return { pending: true };
    return { skip: tooLargeReason };
}
