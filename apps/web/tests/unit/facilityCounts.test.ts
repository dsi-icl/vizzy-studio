import { describe, expect, test } from 'bun:test';

import { partialCounts, wallAttention } from '../../src/components/operations/wallAttention';
import {
    distinctScreens,
    mergeWallPresence,
    wallScreenTotals,
    wallScreenCounts
} from '../../src/server/cluster/presence';

const screen = (col: number, row: number, deviceId: string | null) => ({ col, row, deviceId });
const lab = { columns: 2, rows: 2 };
const assigned = new Map([
    ['a', 'lab'],
    ['b', 'lab'],
    ['c', 'lab'],
    ['d', 'lab']
]);

describe('Facility counts across the cluster (decision 95; OPS-02, OPS-13, OPS-17)', () => {
    test('screens connected to another gateway count as connected', () => {
        const presence = mergeWallPresence(
            'lab',
            new Map([['lab', { screens: [screen(0, 0, 'a')], controllers: 0 }]]),
            [
                {
                    walls: new Map([
                        ['lab', { screens: [screen(1, 0, 'b'), screen(0, 1, 'c')], controllers: 0 }]
                    ])
                }
            ],
            true
        );
        const counts = wallScreenCounts('lab', presence, lab, 8, assigned);
        expect(counts).toEqual({ total: 4, connected: 3, waiting: 0, complete: true });
        expect(wallAttention({ wallId: 'lab', screens: counts })?.title).toBe(
            'lab: 1 screen not connected'
        );
    });
    test('counts are per wall against its screens, and enrolled screens never wait to enrol (flow review 48)', () => {
        // A 2 × 2 wall with eight stale enrolments, its four screens connected, one duplicated
        // tab and one browser not enrolled.
        const counts = wallScreenCounts(
            'lab',
            {
                screens: [
                    screen(0, 0, 'a'),
                    screen(0, 0, 'a'),
                    screen(1, 0, 'b'),
                    screen(0, 1, 'c'),
                    screen(1, 1, 'd'),
                    screen(1, 1, null)
                ],
                complete: true
            },
            lab,
            8,
            assigned
        );
        expect(counts).toEqual({ total: 4, connected: 4, waiting: 1, complete: true });
        expect(wallAttention({ wallId: 'lab', screens: counts })).toBeNull();
    });
    test('while a gateway has not reported, the count is a lower bound and not called an outage', () => {
        const counts = wallScreenCounts(
            'lab',
            { screens: [screen(0, 0, 'a')], complete: false },
            lab,
            4,
            assigned
        );
        expect(counts.connected).toBe(1);
        // No wall is called disconnected on a partial count; one item says the counts are partial.
        expect(wallAttention({ wallId: 'lab', boundProjectId: 'p', screens: counts })).toBeNull();
        expect(partialCounts([{ wallId: 'lab', screens: counts }])?.title).toBe(
            'Screen counts are incomplete'
        );
        expect(partialCounts([])).toBeNull();
    });
    test('one count of distinct devices everywhere: duplicates once, shared positions each', () => {
        // Device a reported by two gateways, b and c at the same position on a wall with no layout,
        // and one browser that is not enrolled.
        const screens = [
            screen(0, 0, 'a'),
            screen(0, 0, 'a'),
            screen(1, 0, 'b'),
            screen(1, 0, 'c'),
            screen(0, 0, null)
        ];
        // Run's Walls table and the editors' wall count.
        expect(distinctScreens(screens)).toHaveLength(4);
        // Facility, with no layout: three enrolled devices connected, one waiting.
        expect(wallScreenCounts('lab', { screens, complete: true }, null, 3, assigned)).toEqual({
            total: 3,
            connected: 3,
            waiting: 1,
            complete: true
        });
    });
    test('the monitor count Capacity shows takes each device once across gateways', () => {
        // Device a reported here and by a peer, b only by the peer, one browser not enrolled.
        const totals = wallScreenTotals(
            new Map([
                ['lab', { screens: [screen(0, 0, 'a'), screen(0, 0, null)], controllers: 0 }]
            ]),
            [
                new Map([
                    ['lab', { screens: [screen(0, 0, 'a'), screen(1, 0, 'b')], controllers: 1 }]
                ])
            ]
        );
        expect(totals.get('lab')).toBe(3);
    });
});
