/// <reference types="bun" />
import { test, expect } from 'bun:test';

import { accountRoles, effective, hasPermission, type RoleDefinition } from './permissions';
test('primary roles and independent legacy flags retain their provenance', () => {
    expect(accountRoles({})).toEqual(['user']);
    expect(
        accountRoles({ role: 'operator', trustedPublisher: true, canManageSignage: true })
    ).toEqual(['operator', 'publisher', 'signage']);
    expect(accountRoles({ role: 'user', canManageSignage: true })).toEqual(['user', 'signage']);
    expect(() => accountRoles({ role: 'unsupported' })).toThrow();
});
test('additional roles are additive, deduplicated and independent of display names', () => {
    const media: RoleDefinition = {
        system: false,
        id: 'a',
        name: 'AV',
        revision: 1,
        description: '',
        permissions: ['processing.manage']
    };
    const delegated = effective(['user', 'a', 'a', 'publisher', 'signage'], [media]);
    expect(delegated).toEqual([
        'project.publish',
        'signage.manage',
        'processing.view',
        'processing.manage'
    ]);
    expect(effective(['a'], [{ ...media, name: 'Media' }])).toEqual([
        'processing.view',
        'processing.manage'
    ]);
    expect(hasPermission({ permissions: delegated }, 'processing.view')).toBe(true);
    expect(effective(['operator', 'publisher'])).toEqual(effective(['operator']));
});
