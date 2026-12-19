import { browserState } from '@repo/ui/lib/browser-storage';
import { create } from 'zustand';

/** Where the code was left in a file: its selection and how far it was scrolled. */
export type FileView = { anchor: number; head: number; scrollTop: number };

/**
 * The code editor's open files (prototype S08/S09 "Open files"), shared by Source and Split so
 * moving between Slides, Split and Source keeps them: the tabs, the file shown, where each file was
 * left and which ones carry edits not yet saved as a version. Kept per working copy (`project` or
 * `project:branch`) in this browser, so a reload keeps them too: working state, not a preference.
 */
export type OpenFiles = {
    tabs: string[];
    active: string;
    views: Record<string, FileView>;
    dirty: string[];
};

const EMPTY: OpenFiles = { tabs: [], active: '', views: {}, dirty: [] };
const key = (id: string) => 'studio-open-files:' + id;

function read(id: string): OpenFiles {
    try {
        const raw = browserState.getItem(key(id));
        if (!raw) return EMPTY;
        const value = JSON.parse(raw) as Partial<OpenFiles>;
        const tabs = Array.isArray(value.tabs)
            ? value.tabs.filter((t): t is string => typeof t === 'string')
            : [];
        return {
            tabs,
            active:
                typeof value.active === 'string' && tabs.includes(value.active) ? value.active : '',
            views: value.views && typeof value.views === 'object' ? value.views : {},
            dirty: Array.isArray(value.dirty) ? value.dirty.filter((d) => tabs.includes(d)) : []
        };
    } catch {
        return EMPTY;
    }
}

type Store = { byId: Record<string, OpenFiles> };
const useStore = create<Store>()(() => ({ byId: {} }));

const stored = new Map<string, OpenFiles>();

export function openFilesOf(id: string): OpenFiles {
    const known = useStore.getState().byId[id];
    if (known) return known;
    if (!stored.has(id)) stored.set(id, read(id));
    return stored.get(id)!;
}

function update(id: string, change: (files: OpenFiles) => OpenFiles) {
    const next = change(openFilesOf(id));
    useStore.setState((s) => ({ byId: { ...s.byId, [id]: next } }));
    browserState.setItem(key(id), JSON.stringify(next));
}

export function useOpenFiles(id: string): OpenFiles {
    return useStore((s) => s.byId[id]) ?? openFilesOf(id);
}

/** Shows a file: focuses its tab, or adds one after the file shown. */
export function openTab(id: string, path: string) {
    update(id, (files) => {
        if (files.tabs.includes(path)) return { ...files, active: path };
        const at = files.tabs.indexOf(files.active);
        const tabs = [...files.tabs];
        tabs.splice(at < 0 ? tabs.length : at + 1, 0, path);
        return { ...files, tabs, active: path };
    });
}

/** Closes a tab; returns the file to show next (a neighbour), or '' when none is left. */
export function closeTab(id: string, path: string): string {
    let next = '';
    update(id, (files) => {
        const at = files.tabs.indexOf(path);
        if (at < 0) return files;
        const tabs = files.tabs.filter((t) => t !== path);
        const { [path]: _gone, ...views } = files.views;
        next = files.active === path ? (tabs[at] ?? tabs[at - 1] ?? '') : files.active;
        return { tabs, active: next, views, dirty: files.dirty.filter((d) => d !== path) };
    });
    return next;
}

/** Keeps only tabs whose files still exist. */
export function keepTabs(id: string, exists: (path: string) => boolean) {
    const files = openFilesOf(id);
    if (files.tabs.every(exists)) return;
    for (const path of files.tabs) if (!exists(path)) closeTab(id, path);
}

export function rememberView(id: string, path: string, view: FileView) {
    update(id, (files) =>
        files.tabs.includes(path) ? { ...files, views: { ...files.views, [path]: view } } : files
    );
}

export function markDirty(id: string, path: string) {
    if (openFilesOf(id).dirty.includes(path)) return;
    update(id, (files) =>
        files.tabs.includes(path) ? { ...files, dirty: [...files.dirty, path] } : files
    );
}

/** A saved version holds every edit: no file is dirty any more. */
export function clearDirty(id: string) {
    if (!openFilesOf(id).dirty.length) return;
    update(id, (files) => ({ ...files, dirty: [] }));
}
