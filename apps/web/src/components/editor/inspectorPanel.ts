import { preferences } from '@repo/ui/lib/browser-storage';
import { useSyncExternalStore } from 'react';

/**
 * Whether the editor's inspector is hidden from the tool row (S05/panels-collapsed), kept per
 * person like the left panel (decision 55).
 */
const KEY = 'studio-inspector-hidden';
const listeners = new Set<() => void>();

function set(hidden: boolean) {
    preferences.setItem(KEY, hidden ? '1' : '0');
    for (const listener of listeners) listener();
}

export function useInspectorPanel() {
    const hidden = useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => preferences.getItem(KEY) === '1',
        () => false
    );
    return { hidden, toggle: () => set(!hidden), show: () => set(false) };
}
