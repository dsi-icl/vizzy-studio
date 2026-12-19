import { useAuth } from '@repo/auth/tanstack/hooks';
import { PaneMemoryProvider, type PaneMemory } from '@repo/ui/components/resizable';
import { browserState } from '@repo/ui/lib/browser-storage';
import { ThemeProvider } from '@repo/ui/lib/theme-provider';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

import {
    applyPreferenceChange,
    type AccountPreferences,
    NO_PREFERENCES,
    sizeClassOf,
    type PreferenceChange,
    type SizeClass,
    type Theme
} from '~/lib/accountPreferences';
import { PreferenceContext, type PreferenceStore } from '~/lib/preferenceStore';
import { $changePreferences, $getPreferences } from '~/server/accountPreferences.fns';

/**
 * The signed-in person's preferences (decision 105), read with the page and changed in place.
 * Every change is sent to their account at once, in order; a page closing mid-change still
 * delivers it. Signed out there is no account: choices last for the page, and the theme stays in
 * this browser (the only local copy, for signed-out screens such as sign-in and the Gallery).
 */
export const preferencesQueryOptions = (owner: string | null | undefined) =>
    queryOptions({
        queryKey: ['account-preferences', owner ?? null],
        queryFn: () => (owner ? $getPreferences() : NO_PREFERENCES),
        staleTime: Infinity
    });

const delivered = (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, { ...init, keepalive: true });
let sending: Promise<unknown> = Promise.resolve();

function useAccountStore(): PreferenceStore {
    const { user } = useAuth();
    const owner = user?.id ?? null;
    const queryClient = useQueryClient();
    const { data } = useQuery(preferencesQueryOptions(owner));
    // Held in state too, so a change shows in the same render as the event that made it (a
    // controlled checkbox, for one); a newer stored record from the server replaces it.
    const [held, setHeld] = useState({ owner, data, preferences: data ?? NO_PREFERENCES });
    if (held.owner !== owner || held.data !== data)
        setHeld({ owner, data, preferences: data ?? NO_PREFERENCES });
    const change = useCallback(
        (next: PreferenceChange) => {
            const { queryKey } = preferencesQueryOptions(owner);
            const apply = (prev: AccountPreferences | undefined) =>
                applyPreferenceChange(prev ?? NO_PREFERENCES, next);
            setHeld((prev) => ({ ...prev, preferences: apply(prev.preferences) }));
            queryClient.setQueryData(queryKey, apply);
            if (!owner) return;
            sending = sending
                .then(() => $changePreferences({ data: next, fetch: delivered }))
                .catch(() => queryClient.invalidateQueries({ queryKey }));
        },
        [owner, queryClient]
    );
    const preferences = held.owner === owner ? held.preferences : (data ?? NO_PREFERENCES);
    return useMemo(() => ({ owner, preferences, change }), [owner, preferences, change]);
}

function watchWidth(changed: () => void) {
    window.addEventListener('resize', changed);
    return () => window.removeEventListener('resize', changed);
}

const currentSizeClass = () => sizeClassOf(window.innerWidth);

/**
 * This window's size class; panel sizes are remembered per class. Null while the server renders
 * and while the page hydrates, so the first frame matches the server's default sizes; remembered
 * groups apply their sizes right after.
 */
export function useSizeClass(): SizeClass | null {
    return useSyncExternalStore(watchWidth, currentSizeClass, () => null);
}

function useSignedOutTheme() {
    const [theme, setTheme] = useState<Theme>(
        () =>
            (typeof window === 'undefined'
                ? null
                : (browserState.getItem('theme') as Theme | null)) ?? 'system'
    );
    const choose = useCallback((next: Theme) => {
        if (next === 'system') browserState.removeItem('theme');
        else browserState.setItem('theme', next);
        setTheme(next);
    }, []);
    return [theme, choose] as const;
}

/** Gives the page the person's preferences, theme and remembered panel sizes. */
export function PreferencesProvider({ children }: { children: React.ReactNode }) {
    const store = useAccountStore();
    const { owner, preferences, change } = store;
    const [localTheme, setLocalTheme] = useSignedOutTheme();
    const sizeClass = useSizeClass();
    const setAccountTheme = useCallback((theme: Theme) => change({ theme }), [change]);
    const panes = sizeClass ? preferences.panes[sizeClass] : undefined;
    const memory = useMemo<PaneMemory>(
        () => ({
            layoutOf: (group) => panes?.[group],
            remember: (group, layout) => sizeClass && change({ pane: { sizeClass, group, layout } })
        }),
        [panes, sizeClass, change]
    );
    return (
        <PreferenceContext value={store}>
            <ThemeProvider
                theme={owner ? preferences.theme : localTheme}
                setTheme={owner ? setAccountTheme : setLocalTheme}
            >
                <PaneMemoryProvider memory={memory}>{children}</PaneMemoryProvider>
            </ThemeProvider>
        </PreferenceContext>
    );
}

/** The theme to draw the first frame with: the account's, or null to read this browser's. */
export function useInitialTheme(): Theme | null {
    const { user } = useAuth();
    const { data } = useQuery(preferencesQueryOptions(user?.id));
    return user ? (data ?? NO_PREFERENCES).theme : null;
}
