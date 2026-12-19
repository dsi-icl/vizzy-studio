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
import { toast } from 'sonner';

import { CodeBoxes, GuestHead, GuestStep } from '~/components/GuestHead';
import { KeyboardToggle } from '~/components/KioskTools';
import { returnTo } from '~/lib/returnTo';
import { z } from '~/lib/zod';
import { $bootstrapStatus } from '~/server/bootstrap.fns';

export const Route = createFileRoute('/_guest/login')({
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

const VIEW_ORDER = { email: 0, choose: 1, otp: 2 } as const;

type View = keyof typeof VIEW_ORDER;

function LoginForm() {
    const [view, setView] = useState<View>('email');
    const [email, setEmail] = useState('');
    const [direction, setDirection] = useState(1);

    const navigateTo = (next: View) => {
        setDirection(VIEW_ORDER[next] >= VIEW_ORDER[view] ? 1 : -1);
        setView(next);
    };

    const { mutate: sendOtp, isPending: isOtpSendPending } = useMutation({
        mutationFn: async (addr: string) =>
            await authClient.emailOtp.sendVerificationOtp(
                { email: addr, type: 'sign-in' },
                {
                    onError: ({ error }) => {
                        toast.error(error.message || 'An error occurred while sending the code.');
                    },
                    onSuccess: () => {
                        navigateTo('otp');
                    }
                }
            )
    });

    const isSending = isOtpSendPending;

    const goBack = () => {
        setDirection(-1);
        setEmail('');
        setView('email');
    };

    return (
        <div className="flex flex-col gap-6">
            <div className="grid">
                <AnimatePresence mode="sync" custom={direction} initial={false}>
                    {view === 'email' && (
                        <GuestStep key="email" direction={direction}>
                            <EmailView
                                onSubmit={(addr) => {
                                    setEmail(addr);
                                    navigateTo('choose');
                                }}
                            />
                        </GuestStep>
                    )}

                    {view === 'choose' && (
                        <GuestStep key="choose" direction={direction}>
                            <div className="flex flex-col gap-6">
                                <GuestHead title="Sign in with a code">
                                    Signing in as <strong className="text-text">{email}</strong>
                                </GuestHead>
                                <Button
                                    className="w-full"
                                    size="lg"
                                    disabled={isSending}
                                    onClick={() => sendOtp(email)}
                                >
                                    {isOtpSendPending && (
                                        <CircleNotchIcon className="animate-spin" />
                                    )}
                                    Send a one-time code
                                </Button>
                                <Button variant="link" className="self-center" onClick={goBack}>
                                    Use a different email
                                </Button>
                            </div>
                        </GuestStep>
                    )}

                    {view === 'otp' && (
                        <GuestStep key="otp" direction={direction}>
                            <OtpView email={email} onBack={goBack} />
                        </GuestStep>
                    )}
                </AnimatePresence>
            </div>
            {view === 'choose' ? null : <KeyboardToggle className="self-center text-text-2" />}
        </div>
    );
}

function EmailView({ onSubmit }: { onSubmit: (email: string) => void }) {
    const inputRef = useRef<HTMLInputElement>(null);

    const form = useForm({
        defaultValues: {
            email: ''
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
                <div className="flex flex-col gap-3">
                    <form.Subscribe selector={(state) => EMAIL_PATTERN.test(state.values.email)}>
                        {(valid) => (
                            <Button type="submit" className="w-full" size="lg" disabled={!valid}>
                                Continue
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
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const { redirect: back } = Route.useSearch();

    const { mutate: verifyOtp, isPending } = useMutation({
        mutationFn: async (otp: string) =>
            await authClient.signIn.emailOtp(
                { email, otp },
                {
                    onError: ({ error }) => {
                        toast.error(error.message || 'Invalid or expired code.');
                        setDigits('');
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries(authQueryOptions());
                        await navigate({ href: returnTo(back) });
                    }
                }
            )
    });

    const appendDigit = useCallback(
        (d: string) => {
            if (isPending) return;
            setDigits((prev) => {
                if (prev.length >= OTP_LENGTH) return prev;
                return prev + d;
            });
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

    useEffect(() => {
        const handlePaste = (e: ClipboardEvent) => {
            if (isPending) return;
            const pasted = e.clipboardData?.getData('text');
            if (!pasted) return;

            e.preventDefault();
            const newDigits = pasted.replace(/\D/g, '').slice(0, OTP_LENGTH);
            if (newDigits) {
                setDigits(newDigits);
            }
        };

        document.addEventListener('paste', handlePaste);
        return () => {
            document.removeEventListener('paste', handlePaste);
        };
    }, [isPending]);

    return (
        <div className="flex flex-col items-center gap-6">
            <GuestHead title="Enter your code">
                We sent a code to <strong className="text-text">{email}</strong>.
            </GuestHead>

            <CodeBoxes value={digits} length={OTP_LENGTH} />

            <p className="flex min-h-5 items-center gap-2 text-text-2" aria-live="polite">
                {isPending ? (
                    <>
                        <CircleNotchIcon className="size-4 animate-spin" aria-hidden />
                        Verifying…
                    </>
                ) : null}
            </p>

            <VirtualNumericKeypad
                onDigit={appendDigit}
                onDelete={deleteDigit}
                disabled={isPending}
            />

            <Button variant="link" onClick={onBack}>
                Use a different email
            </Button>
        </div>
    );
}
