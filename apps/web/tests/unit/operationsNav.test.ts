import { expect, test } from 'bun:test';

import { OPS_GROUPS } from '../../src/components/operations/nav';

// Finding 50: the link says what its page calls itself, as in the prototype (A08: "Activity").
test('the Activity link carries the Activity page name', () => {
    const activity = OPS_GROUPS.find((group) => group.id === 'activity');
    expect(activity?.links).toEqual([{ to: '/admin/audit', label: 'Activity' }]);
});
