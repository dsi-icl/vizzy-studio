import { z } from '~/lib/zod';

/**
 * A person's preferences, stored on their account so they follow them between machines
 * (decision 105): the theme, simple choices such as a list's view or sort, and the sizes of
 * resizable panels. Panel sizes depend on the screen, so they are kept per size class: a laptop and
 * a large monitor each keep their own.
 *
 * This module owns the shape and every limit; the server validates the whole stored record with it.
 */
export const PREFERENCE_LIMITS = {
    /** Distinct choices (view, sort, hidden panels and the like). */
    choices: 64,
    /** Characters in one choice's value; a table's columns are the largest. */
    valueChars: 2000,
    /** Remembered panel groups in one size class. */
    groups: 32,
    /** Panels in one group. */
    panels: 8,
    /** Characters in a choice, group or panel name. */
    nameChars: 96,
    /** The stored record as JSON, in characters. */
    recordChars: 32_768
} as const;

/**
 * Window size classes by width in CSS pixels, smallest first, each with its lower bound. Panel
 * sizes are remembered per class.
 */
export const SIZE_CLASSES = [
    ['compact', 0],
    ['medium', 768],
    ['wide', 1280],
    ['large', 1920]
] as const;
export type SizeClass = (typeof SIZE_CLASSES)[number][0];

/** The size class of a window this many CSS pixels wide. */
export function sizeClassOf(width: number): SizeClass {
    let found: SizeClass = SIZE_CLASSES[0][0];
    for (const [name, from] of SIZE_CLASSES) if (width >= from) found = name;
    return found;
}

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

// Names become stored field names: no dots or dollar signs.
const name = z
    .string()
    .max(PREFERENCE_LIMITS.nameChars)
    .regex(/^[a-z][a-z0-9-]*(:[a-z0-9-]+)*(,[a-z0-9-]+)*$/);
const layout = z
    .record(name, z.number().min(0).max(100))
    .refine((value) => Object.keys(value).length <= PREFERENCE_LIMITS.panels, 'Too many panels');
const sizeClass = z.enum(SIZE_CLASSES.map(([n]) => n) as [SizeClass, ...SizeClass[]]);

export const AccountPreferences = z
    .object({
        theme: z.enum(THEMES).default('system'),
        choices: z
            .record(name, z.string().max(PREFERENCE_LIMITS.valueChars))
            .refine(
                (value) => Object.keys(value).length <= PREFERENCE_LIMITS.choices,
                'Too many choices'
            )
            .default({}),
        panes: z
            .partialRecord(
                sizeClass,
                z
                    .record(name, layout)
                    .refine(
                        (value) => Object.keys(value).length <= PREFERENCE_LIMITS.groups,
                        'Too many panel groups'
                    )
            )
            .default({})
    })
    .strict()
    .refine(
        (value) => JSON.stringify(value).length <= PREFERENCE_LIMITS.recordChars,
        'Preferences are too large'
    );
export type AccountPreferences = z.infer<typeof AccountPreferences>;
export const NO_PREFERENCES: AccountPreferences = { theme: 'system', choices: {}, panes: {} };

/** One change: a theme, choices to set (or clear with null), or one panel group's layout. */
export const PreferenceChange = z
    .object({
        theme: z.enum(THEMES).optional(),
        choices: z.record(name, z.string().max(PREFERENCE_LIMITS.valueChars).nullable()).optional(),
        pane: z.object({ sizeClass, group: name, layout: layout.nullable() }).strict().optional()
    })
    .strict();
export type PreferenceChange = z.infer<typeof PreferenceChange>;

/** Applies a change; the caller validates the result against `AccountPreferences`. */
export function applyPreferenceChange(
    current: AccountPreferences,
    change: PreferenceChange
): AccountPreferences {
    const choices = { ...current.choices };
    for (const [key, value] of Object.entries(change.choices ?? {}))
        if (value === null) delete choices[key];
        else choices[key] = value;
    const panes = { ...current.panes };
    if (change.pane) {
        const groups = { ...panes[change.pane.sizeClass] };
        if (change.pane.layout) groups[change.pane.group] = change.pane.layout;
        else delete groups[change.pane.group];
        panes[change.pane.sizeClass] = groups;
    }
    return { theme: change.theme ?? current.theme, choices, panes };
}
