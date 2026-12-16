import { expect, test } from 'bun:test';

import type { Relay } from '../cluster/protocol';
import { rebootAcrossGateways, receiveControl } from './bus.control';

test('wall reboot includes remote screens once per gateway and preserves node selection', async () => {
    const node = { c: 1, r: 0 };
    const cluster = {
        status: () => ({ boot: 'self', members: ['self', 'a', 'b'].map((boot) => ({ boot })) }),
        relay: (event: Relay) => {
            if (event.kind !== 'wall_reboot') throw Error('unexpected relay');
            expect(event.node).toEqual(node);
            for (const peer of ['self', 'a', 'a', 'b'])
                receiveControl(
                    { kind: 'wall_reboot_result', request: event.request, sent: 1 },
                    peer
                );
        }
    };
    expect(
        await rebootAcrossGateways(
            () => 0,
            'dual',
            node,
            cluster as unknown as Parameters<typeof rebootAcrossGateways>[3]
        )
    ).toBe(2);
});
