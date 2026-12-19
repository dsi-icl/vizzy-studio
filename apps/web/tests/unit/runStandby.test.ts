import { afterAll, describe, expect, spyOn, test } from 'bun:test';

// Two gateways: gateway-1 (this one, boot b1) owns the service; gateway-2 (boot b2) may hold a copy.
const members = [
    { boot: 'b1', node: 'gateway-1', connected: true, draining: false, compatible: true },
    { boot: 'b2', node: 'gateway-2', connected: true, draining: false, compatible: true }
];
// This gateway's cluster, as the server sets it at start-up.
const cluster = process as NodeJS.Process & { __vizzyCluster?: { current?: unknown } };
const previous = cluster.__vizzyCluster;
cluster.__vizzyCluster = {
    current: { boot: 'b1', status: () => ({ members }), workspace: { send: () => true } }
};
afterAll(() => {
    cluster.__vizzyCluster = previous;
});
const { routing } = await import('../../src/server/workspace/routing');
const { services } = await import('../../src/server/workspace/services');

let now = 1_000_000;
const clock = spyOn(performance, 'now').mockImplementation(() => now);
afterAll(() => clock.mockRestore());

const id = 'p:service:tiles';
const releaseId = 'a'.repeat(24);
const release = {
    _id: releaseId,
    services: { tiles: { mode: 'always', version: 3, warm: true } }
} as never;
const run = {
    id,
    release: releaseId,
    ready: true,
    active: true,
    error: false,
    workerNode: 'gateway-1',
    updated: 1,
    recoveries: 0
} as never;
const hooks = {
    standby: () => {},
    snapshot: () => {},
    wake: () => {},
    invoke: async () => null
};
const from = (boot: string, message: object) =>
    routing.receive(JSON.stringify(message), boot, hooks);

describe('the warm standby Run shows (OPS-P-170), from the real router', () => {
    test('is the gateway that acknowledged a copy, never the owner', () => {
        routing.advertise(true);
        from('b2', { type: 'slots', capacity: 4, free: 4 });
        from('b2', { type: 'cached', id, release: releaseId, sequence: 41 });
        expect(routing.standby(id, releaseId)).toEqual({ node: 'gateway-2', sequence: 41 });
        expect(services('p', release, 0, [run], 'run')[0]!.standby).toEqual({
            node: 'gateway-2',
            sequence: 41
        });
        // The owner acknowledging its own checkpoint is no standby.
        routing.acknowledge(id, releaseId, 42);
        expect(services('p', release, 0, [run], 'run')[0]!.standby).toBeNull();
    });
    test('excludes a peer that stopped reporting, and a copy of another release', () => {
        const other = 'q:service:tiles';
        from('b2', { type: 'slots', capacity: 4, free: 4 });
        from('b2', { type: 'cached', id: other, release: releaseId, sequence: 7 });
        expect(routing.standby(other, 'b'.repeat(24))).toBeUndefined();
        expect(routing.standby(other, releaseId)).toEqual({ node: 'gateway-2', sequence: 7 });
        // gateway-2 still acknowledges the copy but has stopped reporting its slots.
        now += 3_500;
        routing.advertise(true);
        from('b2', { type: 'cached', id: other, release: releaseId, sequence: 8 });
        expect(routing.candidates(other).map((m) => m.node)).toEqual(['gateway-1']);
        expect(routing.standby(other, releaseId)).toBeUndefined();
    });
});
