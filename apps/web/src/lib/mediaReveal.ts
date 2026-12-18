import { create } from 'zustand';

/**
 * Asks the editor's Media panel to show one file: open its folder, scroll to it, focus it and mark
 * it briefly. Each request has a fresh id so asking again for the same file shows it again.
 */
type MediaRevealState = {
    request: { url: string; name?: string; id: number } | null;
    reveal: (url: string, name?: string) => void;
};

let next = 1;
export const useMediaReveal = create<MediaRevealState>()((set) => ({
    request: null,
    reveal: (url, name) => set({ request: { url, name, id: next++ } })
}));

const bare = (url: string) => url.replace(/^\/api\/assets\//, '');

/**
 * The project file a media layer shows, matched by its stored address. Identical uploads share an
 * address, so the layer's name (the file name it was placed from) picks between them.
 */
export function assetForUrl<T extends { url: string; name: string }>(
    assets: readonly T[],
    url: string,
    name?: string
) {
    const wanted = bare(url);
    const matches = assets.filter((asset) => bare(asset.url) === wanted);
    const stem = (file: string) => file.replace(/\.[^.]+$/, '');
    return (name && matches.find((asset) => stem(asset.name) === name)) || matches[0];
}
