import { describe, expect, mock, test } from 'bun:test';

// The attention list is worked out from the query states given; the server calls stay out.
mock.module('../../src/server/admin.queries', () => ({
    adminDevicesQueryOptions: () => ({}),
    adminWallsQueryOptions: () => ({})
}));
mock.module('../../src/server/operations.fns', () => ({ $programHealth: () => null }));

const { facilityAttention } = await import('../../src/components/operations/attention');

type Args = Parameters<typeof facilityAttention>;
const answered = <T>(data: T) => ({ data, isPending: false, isError: false });
const pending = { data: undefined, isPending: true, isError: false };
const failed = { data: undefined, isPending: false, isError: true };
const ready = answered({ state: 'ready', mode: 'Linux Bubblewrap', stopped: [] }) as Args[2];
const noWalls = answered([]) as Args[0];
const noDevices = answered([]) as Args[1];

describe('facility attention', () => {
    test('is ready, with nothing listed, once every check answered', () => {
        const attention = facilityAttention(noWalls, noDevices, ready);
        expect(attention.state).toBe('ready');
        expect(attention.items).toEqual([]);
    });

    test('is still loading while the programmable services check is pending', () => {
        expect(facilityAttention(noWalls, noDevices, pending).state).toBe('loading');
        expect(facilityAttention(noWalls, pending, ready).state).toBe('loading');
    });

    test('is an error, not all clear, when walls or devices could not be read', () => {
        expect(facilityAttention(failed, noDevices, ready).state).toBe('error');
        expect(facilityAttention(noWalls, failed, ready).state).toBe('error');
        expect(facilityAttention(failed, noDevices, pending).state).toBe('error');
    });

    test('keeps the items it could work out alongside a failed source', () => {
        const walls = answered([
            {
                wallId: 'lab',
                name: 'Lab',
                screens: { total: 2, connected: 1, waiting: 0, complete: true }
            }
        ]) as Args[0];
        const attention = facilityAttention(walls, failed, ready);
        expect(attention.state).toBe('error');
        expect(attention.items.map((i) => i.title)).toEqual(['Lab: 1 screen not connected']);
    });

    // #18 a: a binding kept while a gateway's presence is unknown reaches an operator.
    test('lists a wall held because gateway presence stayed unknown', () => {
        const walls = answered([
            {
                wallId: 'lab',
                name: 'Lab',
                presenceUnknownSince: 1,
                screens: { total: 1, connected: 1, waiting: 0, complete: true }
            }
        ]) as Args[0];
        const [item] = facilityAttention(walls, noDevices, ready).items;
        expect(item).toMatchObject({
            title: 'Wall Lab may be held: gateway presence unknown',
            to: { to: '/admin/walls/$wallId', params: { wallId: 'lab' } },
            action: 'Investigate'
        });
    });

    test('names an engine that answers its checks but cannot start guests', () => {
        const health = answered({
            state: 'ready',
            mode: 'Development Docker',
            stopped: [],
            cannotStart: { since: 0, failedProbes: 4 }
        }) as Args[2];
        const [item] = facilityAttention(noWalls, noDevices, health).items;
        expect(item).toMatchObject({
            id: 'program-engine-start',
            level: 'error',
            title: 'Container engine answers but cannot start guests',
            to: { to: '/admin/capacity' }
        });
        expect(item!.body).toStartWith('4 probe starts failed since ');
    });
});
