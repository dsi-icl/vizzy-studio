import { CircleNotchIcon } from '@phosphor-icons/react';
import authClient from '@repo/auth/auth-client';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { Field, fieldDescription } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { VirtualEmailKeyboard } from '@repo/ui/components/virtual-email-keyboard';
import { VirtualNumericKeypad } from '@repo/ui/components/virtual-numeric-keypad';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router';
import { AnimatePresence } from 'motion/react';
import { useCallback, useState, useRef, useEffect } from 'react';

import { CodeInput, GuestHead, GuestStep } from '~/components/GuestHead';
import { KeyboardToggle } from '~/components/KioskTools';
import { authFailureMessage, type AuthFailure } from '~/lib/authMessages';
import { returnTo } from '~/lib/returnTo';
import { z } from '~/lib/zod';
import { $bootstrapStatus } from '~/server/bootstrap.fns';

export const Route = createFileRoute('/_guest/login')({
    // A Gallery sends a visitor here and expects them back (GAL-P44); returnTo keeps it on this site.
    validateSearch: z.object({ redirect: z.string().max(2048).optional() }),
    beforeLoad: async () => {
        const status = await $bootstrapStatus();
        if (status.requiresBootstrap) {
            throw redirect({ to: '/bootstrap' });
        }
    },
    head: () => ({
        meta: [{ title: 'Sign in · Vizzy Studio' }]
    }),
    component: LoginForm
});

const OTP_LENGTH = 6;
const EMAIL_PATTERN = /.+@.+\..+/;

type View = 'email' | 'otp';

/** Sends a sign-in code; failures read in plain words (finding: no raw server codes). */
function useSendCode(onSent: () => void) {
    const [error, setError] = useState<string | null>(null);
    const mutation = useMutation({
        mutationFn: async (addr: string) => {
            setError(null);
            const result = await authClient.emailOtp.sendVerificationOtp({
                email: addr,
                type: 'sign-in'
            });
            if (result.error) throw result.error;
        },
        onError: (failure) => setError(authFailureMessage('send-code', failure as AuthFailure)),
        onSuccess: onSent
    });
    return { send: mutation.mutate, pending: mutation.isPending, error };
}

function LoginForm() {
    const [view, setView] = useState<View>('email');
    const [email, setEmail] = useState('');
    const [direction, setDirection] = useState(1);
    const { send, pending, error } = useSendCode(() => {
        setDirection(1);
        setView('otp');
    });

    const goBack = () => {
        setDirection(-1);
        setView('email');
    };

    return (
        <div className="flex flex-col gap-6">
            <div className="grid">
                <AnimatePresence mode="sync" custom={direction} initial={false}>
                    {view === 'email' && (
                        <GuestStep key="email" direction={direction}>
                            <EmailView
                                initialEmail={email}
                                pending={pending}
                                error={error}
                                onSubmit={(addr) => {
                                    setEmail(addr);
                                    send(addr);
                                }}
                            />
                        </GuestStep>
                    )}

                    {view === 'otp' && (
                        <GuestStep key="otp" direction={direction}>
                            <OtpView email={email} onBack={goBack} />
                        </GuestStep>
                    )}
                </AnimatePresence>
            </div>
            <KeyboardToggle className="self-center text-text-2" />
        </div>
    );
}

function EmailView({
    initialEmail,
    pending,
    error,
    onSubmit
}: {
    initialEmail: string;
    pending: boolean;
    error: string | null;
    onSubmit: (email: string) => void;
}) {
    const inputRef = useRef<HTMLInputElement>(null);

    const form = useForm({
        defaultValues: {
            email: initialEmail
        },
        onSubmit: ({ value }) => {
            if (!EMAIL_PATTERN.test(value.email)) return;
            onSubmit(value.email);
        }
    });
    useEffect(() => {
        if (!import.meta.env.DEV) return;
        const address = location.hash.slice(1);
        if (/^(admin|editor|collaborator|viewer)@example\.test$/.test(address))
            form.setFieldValue('email', address);
    }, [form]);

    const handleVirtualKey = useCallback(
        (key: string) => {
            form.setFieldValue('email', form.getFieldValue('email') + key);
            inputRef.current?.focus();
        },
        [form]
    );

    const handleVirtualDelete = useCallback(() => {
        form.setFieldValue('email', form.getFieldValue('email').slice(0, -1));
        inputRef.current?.focus();
    }, [form]);

    return (
        <div className="flex flex-col items-center gap-6">
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    form.handleSubmit();
                }}
                className="flex w-full flex-col gap-6"
            >
                <GuestHead title="Welcome to Vizzy Studio">Enter your email to sign in.</GuestHead>
                <form.Field
                    name="email"
                    validators={{
                        onChange: z.string().regex(EMAIL_PATTERN, 'Enter a valid email address.')
                    }}
                >
                    {(field) => {
                        const error = field.state.meta.errors
                            .map((e) => e?.message)
                            .filter(Boolean)
                            .join(', ');
                        return (
                            <Field id={field.name} label="Email" error={error || undefined}>
                                <Input
                                    ref={inputRef}
                                    id={field.name}
                                    name={field.name}
                                    type="email"
                                    autoComplete="email"
                                    placeholder="hello@imperial.ac.uk"
                                    aria-invalid={error ? true : undefined}
                                    aria-describedby={
                                        error ? fieldDescription(field.name) : undefined
                                    }
                                    value={field.state.value}
                                    onBlur={field.handleBlur}
                                    onChange={(e) => field.handleChange(e.target.value)}
                                />
                            </Field>
                        );
                    }}
                </form.Field>
                <p role="alert" className="min-h-5 text-center text-err empty:hidden">
                    {error}
                </p>
                <div className="flex flex-col gap-3">
                    <form.Subscribe selector={(state) => EMAIL_PATTERN.test(state.values.email)}>
                        {(valid) => (
                            <Button
                                type="submit"
                                className="w-full"
                                size="lg"
                                disabled={!valid || pending}
                            >
                                {pending && <CircleNotchIcon className="animate-spin" />}
                                Send a sign-in code
                            </Button>
                        )}
                    </form.Subscribe>
                    <Button
                        variant="outline"
                        className="w-full"
                        size="lg"
                        nativeButton={false}
                        render={<Link to="/" />}
                    >
                        Cancel
                    </Button>
                </div>
            </form>

            <VirtualEmailKeyboard onKey={handleVirtualKey} onDelete={handleVirtualDelete} />
        </div>
    );
}

function OtpView({ email, onBack }: { email: string; onBack: () => void }) {
    const [digits, setDigits] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [resent, setResent] = useState(false);
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const { redirect: back } = Route.useSearch();
    const resend = useSendCode(() => {
        setDigits('');
        setError(null);
        setResent(true);
    });

    const { mutate: verifyOtp, isPending } = useMutation({
        mutationFn: async (otp: string) => {
            setError(null);
            const result = await authClient.signIn.emailOtp({ email, otp });
            if (result.error) throw result.error;
        },
        onError: (failure) => {
            setError(authFailureMessage('check-code', failure as AuthFailure));
            setDigits('');
        },
        onSuccess: async () => {
            await queryClient.invalidateQueries(authQueryOptions());
            // A full load, so the page's socket handshakes with the new session.
            if (back) window.location.assign(returnTo(back));
            else await navigate({ to: '/quarry' });
        }
    });

    const appendDigit = useCallback(
        (d: string) => {
            if (isPending) return;
            setDigits((prev) => (prev.length >= OTP_LENGTH ? prev : prev + d));
        },
        [isPending]
    );

    const deleteDigit = useCallback(() => {
        if (isPending) return;
        setDigits((prev) => prev.slice(0, -1));
    }, [isPending]);

    // Auto-submit when all digits are entered
    useEffect(() => {
        if (digits.length === OTP_LENGTH && !isPending) {
            verifyOtp(digits);
        }
    }, [digits, isPending, verifyOtp]);

    const status = isPending
        ? 'Verifying…'
        : (error ?? resend.error ?? (resent ? 'We sent a new code.' : null));

    return (
        <div className="flex flex-col items-center gap-6">
            <GuestHead title="Enter your code">
                We sent a code to <strong className="text-text">{email}</strong>.
            </GuestHead>

            <CodeInput
                value={digits}
                onChange={setDigits}
                length={OTP_LENGTH}
                disabled={isPending}
            />

            <p
                className="flex min-h-5 items-center gap-2 text-center text-text-2 data-error:text-err"
                data-error={(!isPending && (error ?? resend.error)) || undefined}
                aria-live="polite"
            >
                {isPending ? <CircleNotchIcon className="size-4 animate-spin" aria-hidden /> : null}
                {status}
            </p>

            <VirtualNumericKeypad
                onDigit={appendDigit}
                onDelete={deleteDigit}
                disabled={isPending}
            />

            <div className="flex flex-col items-center">
                <Button
                    variant="link"
                    disabled={resend.pending || isPending}
                    onClick={() => resend.send(email)}
                >
                    {resend.pending && <CircleNotchIcon className="animate-spin" />}
                    Send a new code
                </Button>
                <Button variant="link" onClick={onBack}>
                    Use a different email
                </Button>
            </div>
        </div>
    );
}
