import { expect, test } from 'bun:test';

import { returnTo } from '../../src/lib/returnTo';

test('sign-in returns to the page the person came from (PLT-06)', () => {
    expect(returnTo('/admin/walls')).toBe('/admin/walls');
    expect(returnTo('/quarry/projects/p1/versions?branch=b#top')).toBe(
        '/quarry/projects/p1/versions?branch=b#top'
    );
});
test('only same-origin relative paths are followed', () => {
    for (const value of [
        undefined,
        '',
        'admin/walls',
        'https://evil.example/',
        '//evil.example/path',
        '/\\evil.example',
        '/\t/evil.example',
        'javascript:alert(1)',
        '/login?redirect=/admin',
        '/bootstrap'
    ])
        expect(returnTo(value)).toBe('/quarry');
});
