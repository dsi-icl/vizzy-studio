import { useMediaQuery } from '@repo/ui/hooks/use-media-query';
import { useEffect, useSyncExternalStore } from 'react';

import { useFlagPreference } from '~/lib/preferenceStore';

/**
 * Whether the editor's inspector is shown, toggled from the tool row (S05/panels-collapsed). Wide
 * screens keep the choice on the person's account, like the left panel (decisions 55 and 105).
 * Below 1024 px the inspector floats over the canvas instead, so it starts closed and the choice
 * lasts for the visit.
 */
const KEY = 'studio-inspector-hidden';
export const NARROW_EDITOR = '(max-width: 1023px)';
const listeners = new Set<() => void>();
let narrowShown = false;
/** Requests to show it from outside React, and how many were acted on: each is acted on once. */
let showRequests = 0;
let shownRequests = 0;

function notify() {
    for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Opens the inspector from outside React, as the slide menu's actions do (decision 89). */
export function showInspector() {
    if (typeof window !== 'undefined' && window.matchMedia(NARROW_EDITOR).matches)
        narrowShown = true;
    else showRequests += 1;
    notify();
}

export function useInspectorPanel() {
    const narrow = useMediaQuery(NARROW_EDITOR);
    const [wideHidden, setWideHidden] = useFlagPreference(KEY);
    const shown = useSyncExternalStore(
        subscribe,
        () => narrowShown,
        () => false
    );
    const requested = useSyncExternalStore(
        subscribe,
        () => showRequests,
        () => 0
    );
    useEffect(() => {
        if (requested <= shownRequests) return;
        shownRequests = requested;
        setWideHidden(false);
    }, [requested, setWideHidden]);
    const hidden = narrow ? !shown : wideHidden;
    const set = (nextHidden: boolean) => {
        if (!narrow) return setWideHidden(nextHidden);
        narrowShown = !nextHidden;
        notify();
    };
    return { hidden, narrow, toggle: () => set(!hidden), show: () => set(false) };
}
