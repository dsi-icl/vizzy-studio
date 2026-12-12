import { test, expect } from 'bun:test';

import { SaveTracker } from './saveTracker';

test('unrelated, canceled and superseded saves cannot mark a later edit saved', () => {
    const tracker = new SaveTracker();
    const ids: string[] = [];
    const start = () =>
        tracker.start(
            (id) => !!ids.push(id),
            () => {
                throw Error('unexpected failure');
            }
        );
    start();
    expect(tracker.accept()).toBe(false);
    tracker.cancel();
    expect(tracker.accept(ids[0])).toBe(false);
    start();
    start();
    expect(tracker.accept(ids[1])).toBe(false);
    expect(tracker.accept(ids[2])).toBe(true);
    expect(tracker.accept(ids[2])).toBe(false);
});
test('offline and unanswered requests each report one failure', async () => {
    const tracker = new SaveTracker(1);
    const failures: string[] = [];
    tracker.start(
        () => false,
        (error) => failures.push(error)
    );
    expect(failures).toHaveLength(1);
    await new Promise<void>((resolve) =>
        tracker.start(
            () => true,
            (error) => {
                failures.push(error);
                resolve();
            }
        )
    );
    expect(failures).toHaveLength(2);
});
