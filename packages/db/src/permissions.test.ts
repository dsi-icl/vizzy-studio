/// <reference types="bun" />
import { test, expect } from 'bun:test';

import { accountRoles, effective, hasPermission } from './permissions';
test('primary roles and independent legacy flags retain their provenance', () => {
    expect(accountRoles({})).toEqual(['user']);
    expect(
        accountRoles({ role: 'operator', trustedPublisher: true, canManageSignage: true })
    ).toEqual(['operator', 'publisher', 'signage']);
    expect(accountRoles({ role: 'user', canManageSignage: true })).toEqual(['user', 'signage']);
    expect(() => accountRoles({ role: 'unsupported' })).toThrow();
});
test('built-in roles are additive and unknown role ids grant nothing', () => {
    const delegated = effective(['user', 'retired-custom-role', 'publisher', 'signage']);
    expect(delegated).toEqual(['project.publish', 'signage.manage']);
    expect(hasPermission({ permissions: delegated }, 'signage.manage')).toBe(true);
    expect(effective(['operator', 'publisher'])).toEqual(effective(['operator']));
    expect(effective(['operator'])).toContain('walls.manage');
    expect(effective(['operator'])).not.toContain('audit.view');
});
