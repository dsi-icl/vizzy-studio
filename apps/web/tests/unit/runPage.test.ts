import { describe, expect, test } from 'bun:test';

import { runsProjectCode } from '../../src/server/workspace/runAccess';
import { serviceState } from '../../src/server/workspace/serviceState';

describe('the Run page (OPS-59)', () => {
    test('is for administrators only, whatever publishing access says (decision 60)', () => {
        expect(runsProjectCode({ user: { email: 'a@example.test', role: 'admin' } })).toBe(true);
        for (const role of ['operator', 'user', 'viewer'] as const)
            expect(
                runsProjectCode({ user: { email: 'p@example.test', role, trustedPublisher: true } })
            ).toBe(false);
        expect(
            runsProjectCode({
                user: { email: 'a@example.test', role: 'admin', impersonatedBy: 'other' }
            })
        ).toBe(false);
    });
    test('a service whose last attempt failed is Crashed, with its restart count', () => {
        const run = {
            error: true,
            active: false,
            updated: 1,
            ready: false,
            release: 'r1',
            recoveries: 3
        };
        expect(serviceState(run, { mode: 'always' }, true, 'r1')).toEqual({
            status: 'Crashed',
            restarts: 3
        });
        expect(
            serviceState({ ...run, error: false, active: true, ready: true }, {}, true, 'r1')
        ).toEqual({ status: 'Running', restarts: 3 });
    });
});
