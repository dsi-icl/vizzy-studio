import { describe, expect, test } from 'bun:test';

import {
    AccountPreferences,
    applyPreferenceChange,
    NO_PREFERENCES,
    PREFERENCE_LIMITS,
    PreferenceChange,
    sizeClassOf
} from '../../src/lib/accountPreferences';
import {
    changePreferences,
    readPreferences,
    type PreferenceStore,
    type StoredPreferences
} from '../../src/server/accountPreferences';

// Decision 105: preferences live on the account; panel sizes are kept per window size class.
describe('window size classes', () => {
    test('a laptop and a large monitor fall in different classes', () => {
        expect(sizeClassOf(375)).toBe('compact');
        expect(sizeClassOf(767)).toBe('compact');
        expect(sizeClassOf(768)).toBe('medium');
        expect(sizeClassOf(1279)).toBe('medium');
        expect(sizeClassOf(1280)).toBe('wide');
        expect(sizeClassOf(1440)).toBe('wide');
        expect(sizeClassOf(1919)).toBe('wide');
        expect(sizeClassOf(1920)).toBe('large');
        expect(sizeClassOf(2560)).toBe('large');
    });
});

describe('the preference record', () => {
    test('each size class keeps its own panel sizes', () => {
        const laptop = applyPreferenceChange(NO_PREFERENCES, {
            pane: { sizeClass: 'wide', group: 'studio-split', layout: { a: 30, b: 70 } }
        });
        const both = applyPreferenceChange(laptop, {
            pane: { sizeClass: 'large', group: 'studio-split', layout: { a: 60, b: 40 } }
        });
        expect(both.panes.wide?.['studio-split']).toEqual({ a: 30, b: 70 });
        expect(both.panes.large?.['studio-split']).toEqual({ a: 60, b: 40 });
        const forgotten = applyPreferenceChange(both, {
            pane: { sizeClass: 'large', group: 'studio-split', layout: null }
        });
        expect(forgotten.panes.large).toEqual({});
        expect(forgotten.panes.wide?.['studio-split']).toEqual({ a: 30, b: 70 });
    });
    test('choices are set and cleared, and the theme is kept', () => {
        const dark = applyPreferenceChange(NO_PREFERENCES, {
            theme: 'dark',
            choices: { 'media-view': 'list' }
        });
        expect(dark).toMatchObject({ theme: 'dark', choices: { 'media-view': 'list' } });
        const cleared = applyPreferenceChange(dark, { choices: { 'media-view': null } });
        expect(cleared).toMatchObject({ theme: 'dark', choices: {} });
    });
    test('names that would become stored field paths and oversized records are refused', () => {
        for (const choices of [{ 'a.b': 'x' }, { $set: 'x' }, { Media: 'x' }])
            expect(PreferenceChange.safeParse({ choices }).success).toBe(false);
        expect(PreferenceChange.safeParse({ owner: 'someone' }).success).toBe(false);
        const long = 'x'.repeat(PREFERENCE_LIMITS.valueChars);
        expect(PreferenceChange.safeParse({ choices: { a: long } }).success).toBe(true);
        expect(PreferenceChange.safeParse({ choices: { a: long + 'x' } }).success).toBe(false);
        const many = Object.fromEntries(
            Array.from({ length: PREFERENCE_LIMITS.choices + 1 }, (_, i) => ['c' + i, 'v'])
        );
        expect(AccountPreferences.safeParse({ choices: many }).success).toBe(false);
        const big = Object.fromEntries(
            Array.from({ length: 20 }, (_, i) => ['c' + i, 'v'.repeat(1900)])
        );
        expect(AccountPreferences.safeParse({ choices: big }).success).toBe(false);
        const panels = Object.fromEntries(
            Array.from({ length: PREFERENCE_LIMITS.panels + 1 }, (_, i) => ['p' + i, 10])
        );
        expect(
            PreferenceChange.safeParse({
                pane: { sizeClass: 'wide', group: 'g', layout: panels }
            }).success
        ).toBe(false);
    });
});

/** An in-memory collection with the operations the store uses. */
function memoryStore() {
    const docs = new Map<string, StoredPreferences>();
    const store = {
        findOne: async ({ _id }: { _id: string }) => structuredClone(docs.get(_id) ?? null),
        insertOne: async (doc: StoredPreferences) => {
            if (docs.has(doc._id)) throw Object.assign(Error('duplicate'), { code: 11000 });
            docs.set(doc._id, structuredClone(doc));
            return { acknowledged: true, insertedId: doc._id };
        },
        updateOne: async (
            filter: { _id: string; revision: number },
            update: { $set: StoredPreferences }
        ) => {
            const doc = docs.get(filter._id);
            if (!doc || doc.revision !== filter.revision) return { matchedCount: 0 };
            docs.set(filter._id, { ...doc, ...structuredClone(update.$set) });
            return { matchedCount: 1 };
        }
    };
    return { docs, store: store as unknown as PreferenceStore };
}

describe('the account store', () => {
    test("a person reads and writes only their own record; another's stays untouched", async () => {
        const { docs, store } = memoryStore();
        await changePreferences(store, 'ada', { theme: 'dark' });
        await changePreferences(store, 'ada', {
            pane: { sizeClass: 'wide', group: 'studio-split', layout: { a: 25, b: 75 } }
        });
        await changePreferences(store, 'grace', { choices: { 'media-view': 'list' } });
        expect(await readPreferences(store, 'ada')).toEqual({
            theme: 'dark',
            choices: {},
            panes: { wide: { 'studio-split': { a: 25, b: 75 } } }
        });
        expect(await readPreferences(store, 'grace')).toEqual({
            theme: 'system',
            choices: { 'media-view': 'list' },
            panes: {}
        });
        expect(await readPreferences(store, 'nobody')).toEqual(NO_PREFERENCES);
        expect([...docs.keys()].sort()).toEqual(['ada', 'grace']);
        expect(docs.get('ada')?.revision).toBe(2);
    });
    test('a change past the limits is refused and the stored record is kept', async () => {
        const { store } = memoryStore();
        await changePreferences(store, 'ada', { choices: { kept: 'yes' } });
        for (let i = 1; i < PREFERENCE_LIMITS.choices; i++)
            await changePreferences(store, 'ada', { choices: { ['c' + i]: 'v' } });
        const over = await changePreferences(store, 'ada', { choices: { over: 'v' } }).then(
            () => 'stored',
            () => 'refused'
        );
        expect(over).toBe('refused');
        const kept = await readPreferences(store, 'ada');
        expect(Object.keys(kept.choices)).toHaveLength(PREFERENCE_LIMITS.choices);
        expect(kept.choices.over).toBeUndefined();
    });
    test('changes made elsewhere at the same time are both kept', async () => {
        const { store } = memoryStore();
        await Promise.all([
            changePreferences(store, 'ada', { theme: 'light' }),
            changePreferences(store, 'ada', { choices: { 'media-sort': 'name-asc' } })
        ]);
        expect(await readPreferences(store, 'ada')).toMatchObject({
            theme: 'light',
            choices: { 'media-sort': 'name-asc' }
        });
    });
});
