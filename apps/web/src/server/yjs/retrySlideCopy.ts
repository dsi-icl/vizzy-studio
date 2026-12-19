import { SlideRevisionConflict } from '@repo/db/collections';

// Only an unmatched revision is known to have written nothing. Re-read the
// head and recompute the entire copy, including layer IDs and undo history.
export async function retrySlideCopy<T>(copy: () => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await copy();
        } catch (error) {
            if (!(error instanceof SlideRevisionConflict) || attempt >= 2) throw error;
        }
    }
}
