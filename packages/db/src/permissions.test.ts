/// <reference types="bun" />
import { test, expect } from 'bun:test';

import { accountRole, accountRoles, effective, hasPermission, permissions } from './permissions';
test('primary roles and the publishing flag retain their provenance', () => {
    expect(accountRoles({})).toEqual(['user']);
    expect(accountRoles({ role: 'user' })).toEqual(['user']);
    expect(accountRoles({ role: 'operator', trustedPublisher: true })).toEqual([
        'operator',
        'publisher'
    ]);
});
// Decision 107: an unknown stored role fails closed, and neither retired name is an alias.
test('an unknown stored role is no role and holds no capability, not even a grant', () => {
    for (const role of ['unsupported', 'ADMIN', 'editor', 'viewer']) {
        expect(accountRole(role)).toBeNull();
        expect(accountRoles({ role, trustedPublisher: true })).toEqual([]);
        for (const key of permissions) expect(hasPermission({ role }, key)).toBe(false);
    }
});
test('built-in roles are additive and unknown role ids grant nothing', () => {
    const delegated = effective(['user', 'retired-custom-role', 'publisher', 'signage']);
    expect(delegated).toEqual(['projects.edit', 'project.publish']);
    expect(hasPermission({ permissions: delegated }, 'signage.manage')).toBe(false);
    expect(hasPermission({ role: 'user' }, 'signage.manage')).toBe(false);
    expect(hasPermission({ role: 'operator' }, 'signage.manage')).toBe(true);
    expect(effective(['operator', 'publisher'])).toEqual(effective(['operator']));
    expect(effective(['operator'])).toContain('walls.manage');
    expect(effective(['operator'])).not.toContain('audit.view');
});
