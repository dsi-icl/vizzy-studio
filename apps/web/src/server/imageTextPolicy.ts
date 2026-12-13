// OCR is optional. These limits apply independently of the installation's tile thresholds.
export const ocrLimits = {
    bytes: 10 * 1024 * 1024,
    pixels: 12_000_000,
    edge: 5120,
    outputEdge: 2000
} as const;

export function imageFile(name: unknown): name is string {
    return (
        typeof name === 'string' && /^[a-z0-9_-][\w.-]*\.(?:png|jpe?g|webp|tiff?|avif)$/i.test(name)
    );
}

export function ocrSource(asset: {
    _id?: unknown;
    url?: unknown;
    size?: number;
    mimeType?: string | null;
    deepZoom?: unknown;
    deepZoomJobId?: unknown;
    hidden?: boolean;
    deletedAt?: unknown;
}) {
    if (
        asset.deepZoom != null ||
        asset.deepZoomJobId != null ||
        asset.hidden ||
        asset.deletedAt != null
    )
        return null;
    if (!imageFile(asset.url) || (asset.size != null && asset.size > ocrLimits.bytes)) return null;
    if (asset.mimeType && !asset.mimeType.startsWith('image/')) return null;
    return asset.url;
}

export function reasonableRaster({
    width,
    height,
    pages,
    format,
    compression
}: {
    width: number;
    height: number;
    pages?: number;
    format?: string;
    compression?: string;
}) {
    return (
        (pages ?? 1) === 1 &&
        width > 0 &&
        height > 0 &&
        width <= ocrLimits.edge &&
        height <= ocrLimits.edge &&
        width * height <= ocrLimits.pixels &&
        (['jpeg', 'png', 'webp', 'tiff'].includes(format ?? '') ||
            (format === 'heif' && compression === 'av1'))
    );
}
