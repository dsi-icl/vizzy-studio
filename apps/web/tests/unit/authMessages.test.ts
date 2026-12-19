import { describe, expect, test } from 'bun:test';

import { authFailureMessage } from '../../src/lib/authMessages';

describe('auth failure messages', () => {
    test('a refused origin never shows the server code', () => {
        const refused = { code: 'INVALID_ORIGIN', message: 'Invalid origin', status: 403 };
        expect(authFailureMessage('send-code', refused)).toBe(
            "We couldn't send a code. Try again."
        );
        expect(authFailureMessage('check-code', refused)).toBe(
            "We couldn't check the code. Try again."
        );
        expect(authFailureMessage('sign-out', refused)).toBe(
            "We couldn't sign you out. Try again."
        );
    });

    test('a wrong code and rate limits get their own words', () => {
        expect(authFailureMessage('check-code', { code: 'INVALID_OTP' })).toContain(
            'wrong or has expired'
        );
        expect(authFailureMessage('send-code', { status: 429 })).toContain('Wait a few minutes');
    });
});
