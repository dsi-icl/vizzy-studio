import { describe, expect, test } from 'bun:test';

import { partialCounts, wallAttention } from '../../src/components/operations/wallAttention';
import { mergeWallPresence, wallScreenCounts } from '../../src/server/cluster/presence';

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
});
