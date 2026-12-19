import type { Collection } from 'mongodb';

import {
    AccountPreferences,
    applyPreferenceChange,
    NO_PREFERENCES,
    type PreferenceChange
} from '~/lib/accountPreferences';

/** One person's stored preferences, keyed by their account id. */
export type StoredPreferences = AccountPreferences & {
    _id: string;
    revision: number;
    updatedAt: Date;
};
export type PreferenceStore = Pick<
    Collection<StoredPreferences>,
    'findOne' | 'insertOne' | 'updateOne'
>;

function current(doc: StoredPreferences | null): AccountPreferences {
    if (!doc) return NO_PREFERENCES;
    const { _id, revision: _revision, updatedAt: _updatedAt, ...stored } = doc;
    return AccountPreferences.safeParse(stored).data ?? NO_PREFERENCES;
}

/** The owner's preferences. There is no way to name another account: owner is the session's. */
export async function readPreferences(store: PreferenceStore, owner: string) {
    return current(await store.findOne({ _id: owner }));
}

/**
 * Applies one change to the owner's preferences and stores the whole record, validated against
 * its shape and limits. Concurrent changes from other tabs or machines are retried, not lost.
 */
export async function changePreferences(
    store: PreferenceStore,
    owner: string,
    change: PreferenceChange
): Promise<AccountPreferences> {
    for (let attempt = 0; attempt < 5; attempt++) {
        const doc = await store.findOne({ _id: owner });
        const next = AccountPreferences.parse(applyPreferenceChange(current(doc), change));
        const updatedAt = new Date();
        if (doc) {
            const written = await store.updateOne(
                { _id: owner, revision: doc.revision },
                { $set: { ...next, revision: doc.revision + 1, updatedAt } }
            );
            if (written.matchedCount) return next;
            continue;
        }
        try {
            await store.insertOne({ _id: owner, ...next, revision: 1, updatedAt });
            return next;
        } catch (error) {
            if ((error as { code?: number }).code !== 11000) throw error;
        }
    }
    throw Error('Preferences changed elsewhere. Try again.');
}
