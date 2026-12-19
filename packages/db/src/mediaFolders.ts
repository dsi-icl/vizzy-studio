/**
 * Media folders: a folder is a path such as `photos/2026` (parts joined by a single slash).
 * An upload names its folder in `AssetDocument.folder`; an empty folder exists as a record in the
 * `mediaFolders` collection. A library's folders are both, with every ancestor. Renaming, moving
 * and removing a folder rewrite the paths below it with the functions here, on the server and in
 * tests alike. Safe for the browser.
 */

/** Longest folder path, in characters. */
export const FOLDER_PATH_MAX = 240;

/** Whether `path` is a valid, non-empty folder path. */
export function isFolderPath(path: string) {
    return (
        path.length > 0 &&
        path.length <= FOLDER_PATH_MAX &&
        path
            .split('/')
            .every(
                (part) =>
                    part.length > 0 &&
                    part === part.trim() &&
                    part !== '.' &&
                    part !== '..' &&
                    !/[\\\p{Cc}]/u.test(part)
            )
    );
}

/** A typed path tidied: spaces around parts and empty parts dropped. `''` is the top level. */
export function cleanFolderPath(input: string) {
    return input
        .split('/')
        .map((part) => part.trim())
        .filter(Boolean)
        .join('/');
}

/** The last part of a path. */
export function folderName(path: string) {
    return path.slice(path.lastIndexOf('/') + 1);
}

/** The folder a path sits in; `''` for the top level. */
export function folderParent(path: string) {
    const at = path.lastIndexOf('/');
    return at < 0 ? '' : path.slice(0, at);
}

/** `name` inside `parent` (`''` for the top level). */
export function joinFolder(parent: string, name: string) {
    return parent ? parent + '/' + name : name;
}

/** Whether `path` is `folder` or inside it. Unfiled (`''` or missing) is inside nothing. */
export function inFolder(path: string | null | undefined, folder: string) {
    return !!path && (path === folder || path.startsWith(folder + '/'));
}

function compareFolders(a: string, b: string) {
    const x = a.split('/');
    const y = b.split('/');
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
        const order = x[i].localeCompare(y[i], 'en-GB', { sensitivity: 'base', numeric: true });
        if (order) return order;
        if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    }
    return x.length - y.length;
}

/** Every folder of these paths and their ancestors, each once, parents before their children. */
export function folderTree(paths: Iterable<string | null | undefined>) {
    const all = new Set<string>();
    for (const path of paths) {
        if (!path) continue;
        const parts = path.split('/');
        for (let i = 1; i <= parts.length; i++) all.add(parts.slice(0, i).join('/'));
    }
    return [...all].sort(compareFolders);
}

/** Whether folder `from` can become `to`: not itself, and not inside itself. */
export function canMoveFolder(from: string, to: string) {
    return isFolderPath(from) && isFolderPath(to) && from !== to && !inFolder(to, from);
}

/** `path` after folder `from` becomes `to` (rename or move); paths outside `from` stay. */
export function moveFolderPath(path: string, from: string, to: string) {
    if (!inFolder(path, from)) return path;
    return to + path.slice(from.length);
}

/**
 * `path` after folder `removed` goes: what was in it moves to its parent, folders inside it
 * included (`a/b/c` becomes `a/c` when `a/b` goes). `''` is the top level (Unfiled).
 */
export function removeFolderPath(path: string, removed: string) {
    if (!inFolder(path, removed)) return path;
    const rest = path.slice(removed.length + 1);
    return rest ? joinFolder(folderParent(removed), rest) : folderParent(removed);
}
