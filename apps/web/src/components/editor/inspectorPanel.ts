import { useMediaQuery } from '@repo/ui/hooks/use-media-query';
import { preferences } from '@repo/ui/lib/browser-storage';
import { useSyncExternalStore } from 'react';

/**
 * Whether the editor's inspector is shown, toggled from the tool row (S05/panels-collapsed). Wide
 * screens keep the choice per person, like the left panel (decision 55). Below 1024 px the inspector
 * floats over the canvas instead, so it starts closed and the choice lasts for the visit.
 */
const KEY = 'studio-inspector-hidden';
export const NARROW_EDITOR = '(max-width: 1023px)';
const listeners = new Set<() => void>();
let narrowShown = false;

function notify() {
    for (const listener of listeners) listener();
}

export function useInspectorPanel() {
    const narrow = useMediaQuery(NARROW_EDITOR);
    const hidden = useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => (narrow ? !narrowShown : preferences.getItem(KEY) === '1'),
        () => false
    );
    const set = (nextHidden: boolean) => {
        if (narrow) narrowShown = !nextHidden;
        else preferences.setItem(KEY, nextHidden ? '1' : '0');
        notify();
    };
    return { hidden, narrow, toggle: () => set(!hidden), show: () => set(false) };
}
