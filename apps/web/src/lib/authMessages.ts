/**
 * Plain words for sign-in and sign-out failures. The auth server answers with codes such as
 * `INVALID_ORIGIN` or `INVALID_OTP`; people see what went wrong and what to do, never the code.
 */

export type AuthFailure = { code?: string; message?: string; status?: number } | null | undefined;

export type AuthStep = 'send-code' | 'check-code' | 'sign-out';

const CODE_REJECTED = new Set(['INVALID_OTP', 'OTP_EXPIRED']);

export function authFailureMessage(step: AuthStep, error: AuthFailure): string {
    const code = error?.code ?? '';
    if (step === 'sign-out') return "We couldn't sign you out. Try again.";
    if (step === 'check-code') {
        if (CODE_REJECTED.has(code))
            return 'That code is wrong or has expired. Check it, or send a new one.';
        if (code === 'TOO_MANY_ATTEMPTS') return 'Too many tries with this code. Send a new one.';
        return "We couldn't check the code. Try again.";
    }
    if (error?.status === 429 || /^Too many /.test(error?.message ?? ''))
        return 'Too many codes were requested. Wait a few minutes, then try again.';
    return "We couldn't send a code. Try again.";
}
