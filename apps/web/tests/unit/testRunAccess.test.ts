import { expect, test } from 'bun:test';

import { startsTestRuns } from '../../src/server/workspace/runAccess';

test('any project editor controls test runs, without publishing access (decision 13d)', () => {
    expect(startsTestRuns({ user: { email: 'editor@example.test', role: 'user' } })).toBe(true);
    expect(
        startsTestRuns({
            user: { email: 'editor@example.test', role: 'user', impersonatedBy: 'admin-id' }
        })
    ).toBe(false);
    expect(startsTestRuns({ guest: true })).toBe(false);
});
