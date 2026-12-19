import { describe, expect, test } from 'bun:test';

import { buildAllowedHosts, buildTrustedOrigins } from '@repo/auth/origins';

describe('auth origins', () => {
    test('a development server accepts both loopback addresses', () => {
        for (const configured of ['http://localhost:3685', 'http://127.0.0.1:3685']) {
            const origins = buildTrustedOrigins([configured], '', true);
            expect(origins).toContain('http://localhost:3685');
            expect(origins).toContain('http://127.0.0.1:3685');
            const hosts = buildAllowedHosts([configured], '', true);
            expect(hosts).toContain('localhost:3685');
            expect(hosts).toContain('127.0.0.1:3685');
            expect(hosts[0]).toBe(configured);
        }
    });

    test('production accepts only the configured origins', () => {
        expect(buildTrustedOrigins(['http://localhost:3870'], '', false)).toEqual([
            'http://localhost:3870'
        ]);
        expect(buildAllowedHosts(['http://localhost:3870'], '', false)).not.toContain(
            '127.0.0.1:3870'
        );
    });

    test('other hosts get no twin and the base URL seeds an empty list', () => {
        expect(buildTrustedOrigins([], 'https://vizzy.example.ac.uk/', true)).toEqual([
            'https://vizzy.example.ac.uk/',
            'https://vizzy.example.ac.uk'
        ]);
    });
});
