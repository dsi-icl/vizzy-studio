import { expect, test } from 'bun:test';

import { activityActor, groupActivity } from '../../src/lib/activityGroups';

const tileFailure = (id: string) => ({
    id,
    action: 'TILE_GATEWAY_FAILED',
    outcome: 'failure',
    resourceType: 'project',
    resourceId: 'p1',
    actorId: 'user:admin@example.test',
    reasonCode: 'UPSTREAM_FAILED',
    executionContext: { operation: 'GET /api/projects/$projectId/tiles/$layer/$z/$x/$y' }
});

test('a burst of identical failures is one row, so what people did stays in view', () => {
    const events = [
        ...Array.from({ length: 48 }, (_, i) => tileFailure('t' + i)),
        { id: 'publish', action: 'PROJECT_PUBLISHED', outcome: 'success', resourceId: 'p1' },
        tileFailure('later')
    ];
    const groups = groupActivity(events);
    expect(groups.map((g) => g.events.length)).toEqual([48, 1, 1]);
    expect(groups[1].events[0].id).toBe('publish');
});

test('people are named in plain words', () => {
    expect(activityActor('user:admin@example.test')).toBe('admin@example.test');
    expect(activityActor('guest')).toBe('Visitor');
    expect(activityActor('device:0123456789abcdef')).toBe('Device 01234567');
});
