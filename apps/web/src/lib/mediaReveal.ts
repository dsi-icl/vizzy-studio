import { inFolder } from '@repo/db/media-folders';
import { create } from 'zustand';

/**
 * Asks the editor's Media panel to show one file: scroll to it, focus it and mark it briefly,
 * opening its folder only when the panel's view does not already list it (`revealPlace`). Each request has a fresh id so asking again for the same file shows it again.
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

type PlacedFile = { public?: boolean | null; projectId?: string | null; folder?: string | null };

/**
 * Whether the Media panel's view lists a file: `null` is All media, `''` Unfiled, and a folder
 * lists its subfolders' files too. Shared files show only in All media.
 */
export function shownIn(place: string | null, asset: PlacedFile, projectId: string) {
    if (place === null) return true;
    if (asset.public || asset.projectId !== projectId) return false;
    return place ? inFolder(asset.folder, place) : !asset.folder;
}

/**
 * The view the Media panel shows a revealed file in: the current one whenever it already lists the
 * file, else the file's own folder (All media for a shared file). Every reveal goes through here.
 */
export function revealPlace(place: string | null, asset: PlacedFile, projectId: string) {
    if (shownIn(place, asset, projectId)) return place;
    return !asset.public && asset.projectId === projectId ? (asset.folder ?? '') : null;
}
