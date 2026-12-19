import { layerName } from './layerNames';
import type { LayerWithEditorState } from './types';

export type Point = { x: number; y: number };

/** What the system clipboard holds, as far as the page may read it. */
export type SystemClipboard = { text: string; images: File[] };

/**
 * Writes the copied layers' names to the system clipboard, so pasting elsewhere gives something
 * readable and a later paste here can tell the editor's own copy from text copied since. Returns
 * the text written; `onFail` runs with it if the browser refuses.
 */
export function writeLayerMarker(
    layers: readonly LayerWithEditorState[],
    onFail: (marker: string) => void
): string | null {
    const marker = layers.map(layerName).join('\n');
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return null;
    void navigator.clipboard.writeText(marker).catch(() => onFail(marker));
    return marker;
}

/** The clipboard of a paste event: available without asking for permission. */
export function clipboardOfEvent(data: DataTransfer | null): SystemClipboard {
    return {
        text: data?.getData('text/plain') ?? '',
        images: [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'))
    };
}

/** The clipboard read on request (the slide menu's Paste), or null when the browser refuses. */
export async function readSystemClipboard(): Promise<SystemClipboard | null> {
    try {
        const items = await navigator.clipboard.read();
        const clip: SystemClipboard = { text: '', images: [] };
        for (const item of items) {
            const image = item.types.find((type) => type.startsWith('image/'));
            if (image) {
                const blob = await item.getType(image);
                clip.images.push(
                    new File([blob], 'Pasted image.' + image.slice(6), { type: image })
                );
            } else if (item.types.includes('text/plain'))
                clip.text ||= await (await item.getType('text/plain')).text();
        }
        return clip;
    } catch {
        return null;
    }
}

/**
 * What a paste puts on the slide (decision 89): images from the system clipboard upload as media;
 * the editor's own copied layers win while the system clipboard still holds what that copy wrote
 * (or could not be read or written); other text becomes a text layer.
 */
export function choosePaste(
    clip: SystemClipboard | null,
    layers: { marker: string | null } | null
): 'images' | 'layers' | 'text' | null {
    if (clip?.images.length) return 'images';
    const text = clip?.text.trim() ?? '';
    if (layers && (!text || layers.marker === null || clip?.text === layers.marker))
        return 'layers';
    return text ? 'text' : null;
}

let uploadMedia: ((file: File, at?: Point) => Promise<void>) | null = null;

/** The slide canvas registers its upload path, so a pasted image uploads as dropped media does. */
export function registerMediaUpload(upload: (file: File, at?: Point) => Promise<void>) {
    uploadMedia = upload;
    return () => {
        if (uploadMedia === upload) uploadMedia = null;
    };
}

export function uploadPastedImages(images: File[], at?: Point) {
    if (!uploadMedia) return false;
    for (const image of images) void uploadMedia(image, at);
    return true;
}
