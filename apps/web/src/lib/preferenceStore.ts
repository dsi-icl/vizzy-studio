import { createContext, use, useCallback } from 'react';

import {
    NO_PREFERENCES,
    type AccountPreferences,
    type PreferenceChange
} from '~/lib/accountPreferences';

/**
 * The signed-in person's preferences as the page sees them (decision 105). `PreferencesProvider`
 * (`lib/preferences.tsx`) fills it from the account and sends every change back.
 */
export type PreferenceStore = {
    owner: string | null;
    preferences: AccountPreferences;
    change: (change: PreferenceChange) => void;
};
export const PreferenceContext = createContext<PreferenceStore>({
    owner: null,
    preferences: NO_PREFERENCES,
    change: () => undefined
});

export function useAccountPreferences() {
    return use(PreferenceContext);
}

/** A remembered choice, such as a list's view: its value and a setter. */
export function usePreference<T extends string>(key: string, fallback: T) {
    const { preferences, change } = useAccountPreferences();
    const value = (preferences.choices[key] as T | undefined) ?? fallback;
    const set = useCallback(
        (next: T) => change({ choices: { [key]: next === fallback ? null : next } }),
        [change, key, fallback]
    );
    return [value, set] as const;
}

/** A remembered on/off choice. */
export function useFlagPreference(key: string) {
    const [value, set] = usePreference<'1' | '0'>(key, '0');
    const setFlag = useCallback((on: boolean) => set(on ? '1' : '0'), [set]);
    return [value === '1', setFlag] as const;
}
