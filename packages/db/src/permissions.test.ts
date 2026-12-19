/// <reference types="bun" />
import { test, expect } from 'bun:test';

import { accountRoles, effective, hasPermission } from './permissions';
test('primary roles and the publishing flag retain their provenance', () => {
    expect(accountRoles({})).toEqual(['viewer']);
    expect(accountRoles({ role: 'user' })).toEqual(['user']);
    expect(accountRoles({ role: 'operator', trustedPublisher: true })).toEqual([
        'operator',
        'publisher'
    ]);
    expect(() => accountRoles({ role: 'unsupported' })).toThrow();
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
