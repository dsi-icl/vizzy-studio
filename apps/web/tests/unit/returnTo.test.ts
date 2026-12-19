import { expect, test } from 'bun:test';

import { returnTo } from '../../src/lib/returnTo';

test('sign-in returns to the page the person came from (PLT-06)', () => {
    expect(returnTo('/admin/walls')).toBe('/admin/walls');
    expect(returnTo('/quarry/projects/p1/versions?branch=b#top')).toBe(
        '/quarry/projects/p1/versions?branch=b#top'
    );
    // A Gallery screen keeps its full address, wall and all (GAL-P44).
    expect(returnTo('/gallery?l=gallery&w=dev-lab')).toBe('/gallery?l=gallery&w=dev-lab');
});
test('only same-origin relative paths are followed', () => {
    for (const value of [
        undefined,
        3,
        '',
        'admin/walls',
        'https://evil.example/',
        '//evil.example/path',
        '/\\evil.example',
        '/\t/evil.example',
        'javascript:alert(1)',
        '/login?redirect=/admin',
        '/bootstrap',
        // Normalising dot segments, percent-encoded dots and control characters must never
        // produce a protocol-relative address.
        '/.//evil.example',
        '/..//evil.example',
        '/%2e//evil.example',
        '/%2E%2E//evil.example',
        '/./\t/evil.example',
        '/./\n/evil.example',
        '/a/..//evil.example',
        '/.\\evil.example',
        // Encoded slashes or backslashes, which a router or proxy may decode into `//`.
        '/%2F%2Fevil',
        '/./%2f/evil',
        '/\\evil',
        '/%5c%5cevil',
        '/quarry/%2F/evil'
    ])
        expect(returnTo(value)).toBe('/quarry');
});
