import { expect, test } from 'bun:test';

import { drainGateway, settleCleanup } from './drain';

test('a failed watcher cannot disconnect a running transcode or skip pending editor writes', async () => {
    const media = Promise.withResolvers<void>();
    const requests = Promise.withResolvers<void>();
    const flushed = Promise.withResolvers<void>();
    const events: string[] = [];
    const result = drainGateway({
        workers: [
            () =>
                settleCleanup([
                    () => {
                        throw Error('watcher disconnected');
                    },
                    async () => {
                        await media.promise;
                        events.push('media');
                    }
                ])
        ],
        requests: () => requests.promise,
        flush: [
            async () => {
                throw Error('storage unavailable');
            },
            () => {
                events.push('editor');
                flushed.resolve();
            }
        ],
        leave: () => {
            events.push('leave');
            throw Error('MongoDB unavailable');
        },
        disconnect: () => {
            events.push('disconnect');
        }
    });
    await Bun.sleep(1);
    expect(events).toEqual([]);
    requests.resolve();
    await flushed.promise;
    await Bun.sleep(1);
    expect(events).toEqual(['editor']);
    media.resolve();
    const error = await result.catch((e: AggregateError) => e);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toHaveLength(3);
    expect(events).toEqual(['editor', 'media', 'leave', 'disconnect']);
});
