// Keep only fields that participate in public playback. Generic text, SDK
// properties and embedded external URLs are not library references.
export interface PublishedSlide {
    layers?: {
        type?: string;
        url?: string;
        stillImage?: string;
        deepZoom?: { assetId?: string; previewUrl?: string };
    }[];
}
export function mediaFilename(value: unknown) {
    if (typeof value !== 'string') return;
    let file = value.trim().split(/[?#]/, 1)[0];
    if (file.startsWith('/api/assets/')) {
        try {
            file = decodeURIComponent(file.slice('/api/assets/'.length));
        } catch {
            return;
        }
    }
    if (file && !/[\\/]/.test(file)) return file;
}

export function indexPublishedMedia(slides: PublishedSlide[]) {
    const files = new Set<string>();
    const tiles = new Set<string>();
    const add = (value: unknown) => {
        const file = mediaFilename(value);
        if (file) files.add(file);
    };
    for (const slide of slides) {
        for (const layer of slide.layers ?? []) {
            if (layer.type === 'image' || layer.type === 'video' || layer.type === 'web')
                add(layer.url);
            if (layer.type === 'video' || layer.type === 'web') add(layer.stillImage);
            if (layer.type === 'image' && layer.deepZoom) {
                if (layer.deepZoom.assetId) tiles.add(layer.deepZoom.assetId);
                add(layer.deepZoom.previewUrl);
            }
        }
    }
    return { files, tiles };
}

// Key the bounded index only by immutable snapshots. Each request still checks
// current visibility, cover selection and publication pointers. Coalesce bursts
// of tile reads while the first request is loading a snapshot.
export function publishedMediaLookup(
    load: (project: string, commit: string, stage: string) => Promise<PublishedSlide[] | null>
) {
    const cache = new Map<string, Promise<ReturnType<typeof indexPublishedMedia> | null>>();
    return async (project: string, commit: string, stage: string) => {
        const key = JSON.stringify([project, commit, stage]);
        const hit = cache.get(key);
        if (hit) return hit;
        const pending = load(project, commit, stage).then((slides) =>
            slides ? indexPublishedMedia(slides) : null
        );
        if (cache.size >= 64) cache.delete(cache.keys().next().value!);
        cache.set(key, pending);
        let result;
        try {
            result = await pending;
            return result;
        } finally {
            if (
                (!result || result.files.size + result.tiles.size > 4096) &&
                cache.get(key) === pending
            )
                cache.delete(key);
        }
    };
}
