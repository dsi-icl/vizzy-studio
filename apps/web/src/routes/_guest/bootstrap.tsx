import { CircleNotchIcon, ShieldCheckIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Checkbox } from '@repo/ui/components/checkbox';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { VirtualNumericKeypad } from '@repo/ui/components/virtual-numeric-keypad';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { AnimatePresence } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { CodeBoxes, GuestHead, GuestStep } from '~/components/GuestHead';
import { KeyboardToggle } from '~/components/KioskTools';
import {
    $bootstrapStatus,
    $requestBootstrapSetupCodeDisplay,
    $submitBootstrapAdminAndSmtp,
    $verifyBootstrapOtpAndFinalize,
    $verifyBootstrapSetupCode
} from '~/server/bootstrap.fns';

const OTP_LENGTH = 6;
const VIEW_ORDER = {
    welcome: 0,
    terminal: 1,
    code: 2,
    details: 3,
    otp: 4
} as const;
type View = keyof typeof VIEW_ORDER;

export const Route = createFileRoute('/_guest/bootstrap')({
    loader: async () => {
        const status = await $bootstrapStatus();
        if (!status.requiresBootstrap) {
            throw redirect({ to: '/login' });
        }
        return status;
    },
    head: () => ({
        meta: [{ title: 'First-run setup · Vizzy Studio' }]
    }),
    component: BootstrapPage
});

function getInitialView(phase: string): View {
    if (phase === 'code_requested') return 'terminal';
    if (phase === 'code_verified') return 'details';
    if (phase === 'smtp_pending_verification') return 'otp';
    return 'welcome';
}

function BootstrapPage() {
    const status = Route.useLoaderData();
    const navigate = useNavigate();
    const [view, setView] = useState<View>(getInitialView(status.phase));
    const [direction, setDirection] = useState(1);

    const [setupCode, setSetupCode] = useState('');
    const [otp, setOtp] = useState('');

    const [adminEmail, setAdminEmail] = useState(status.claimedEmail ?? '');
    const [smtpHost, setSmtpHost] = useState('');
    const [smtpPort, setSmtpPort] = useState('587');
    const [smtpSecure, setSmtpSecure] = useState(false);
    const [smtpRequireTLS, setSmtpRequireTLS] = useState(false);
    const [smtpIgnoreTLS, setSmtpIgnoreTLS] = useState(false);
    const [smtpTlsRejectUnauthorized, setSmtpTlsRejectUnauthorized] = useState(true);
    const [smtpTlsServername, setSmtpTlsServername] = useState('');
    const [smtpConnectionTimeoutMs, setSmtpConnectionTimeoutMs] = useState('10000');
    const [smtpUser, setSmtpUser] = useState('');
    const [smtpPass, setSmtpPass] = useState('');
    const [smtpFrom, setSmtpFrom] = useState('');

    const goTo = (next: View) => {
        setDirection(VIEW_ORDER[next] >= VIEW_ORDER[view] ? 1 : -1);
        setView(next);
    };

    const requestCode = useMutation({
        mutationFn: async () => $requestBootstrapSetupCodeDisplay(),
        onSuccess: () => {
            toast.success('Setup code printed in the server terminal.');
            goTo('terminal');
        },
        onError: (err) => {
            toast.error(err instanceof Error ? err.message : 'Unable to request setup code.');
        }
    });

    const verifyCode = useMutation({
        mutationFn: async () => $verifyBootstrapSetupCode({ data: { code: setupCode } }),
        onSuccess: () => {
            toast.success('Setup code verified.');
            goTo('details');
        },
        onError: (err) => {
            toast.error(err instanceof Error ? err.message : 'Invalid setup code.');
        }
    });

    const submitDetails = useMutation({
        mutationFn: async () =>
            $submitBootstrapAdminAndSmtp({
                data: {
                    adminEmail,
                    smtp: {
                        host: smtpHost,
                        port: Number(smtpPort),
                        secure: smtpSecure,
                        requireTLS: smtpRequireTLS,
                        ignoreTLS: smtpIgnoreTLS,
                        tlsRejectUnauthorized: smtpTlsRejectUnauthorized,
                        tlsServername: smtpTlsServername,
                        connectionTimeoutMs: Number(smtpConnectionTimeoutMs),
                        user: smtpUser,
                        pass: smtpPass,
                        from: smtpFrom
                    }
                }
            }),
        onSuccess: () => {
            setOtp('');
            toast.success('Verification code sent. Check your inbox.');
            goTo('otp');
        },
        onError: (err) => {
            toast.error(
                err instanceof Error ? err.message : 'SMTP validation failed. Check your details.'
            );
        }
    });

    const { mutate: verifyOtpMutate, isPending: isVerifyOtpPending } = useMutation({
        mutationFn: async (code: string) => $verifyBootstrapOtpAndFinalize({ data: { otp: code } }),
        onSuccess: async () => {
            toast.success('Bootstrap complete. You can now sign in.');
            await navigate({ to: '/login' });
        },
        onError: (err) => {
            toast.error(err instanceof Error ? err.message : 'Invalid verification code.');
            setOtp('');
        }
    });

    useEffect(() => {
        if (otp.length === OTP_LENGTH && !isVerifyOtpPending) {
            verifyOtpMutate(otp);
        }
    }, [otp, isVerifyOtpPending, verifyOtpMutate]);

    useEffect(() => {
        if (view !== 'otp') return;

        const handlePaste = (e: ClipboardEvent) => {
            if (isVerifyOtpPending) return;
            const pasted = e.clipboardData?.getData('text');
            if (!pasted) return;

            e.preventDefault();
            const newDigits = pasted.replace(/\D/g, '').slice(0, OTP_LENGTH);
            if (newDigits) {
                setOtp(newDigits);
            }
        };

        document.addEventListener('paste', handlePaste);
        return () => {
            document.removeEventListener('paste', handlePaste);
        };
    }, [view, isVerifyOtpPending]);

    const detailsDisabled = useMemo(
        () =>
            !adminEmail.trim() ||
            !smtpHost.trim() ||
            !smtpPort.trim() ||
            !smtpConnectionTimeoutMs.trim() ||
            !smtpUser.trim() ||
            !smtpPass.trim() ||
            !smtpFrom.trim() ||
            submitDetails.isPending,
        [
            adminEmail,
            smtpHost,
            smtpPort,
            smtpConnectionTimeoutMs,
            smtpUser,
            smtpPass,
            smtpFrom,
            submitDetails.isPending
        ]
    );

    const spinner = <CircleNotchIcon className="animate-spin" />;

    return (
        <div className="grid">
            <AnimatePresence mode="sync" custom={direction} initial={false}>
                {view === 'welcome' && (
                    <GuestStep key="welcome" direction={direction}>
                        <div className="flex flex-col gap-6">
                            <GuestHead title="Set up Vizzy Studio">
                                Set up the first administrator and email delivery.
                            </GuestHead>
                            <div className="rounded-box border border-line bg-panel p-3 text-text-2">
                                <p className="flex items-center gap-2 font-semibold text-text">
                                    <ShieldCheckIcon className="size-4" aria-hidden />
                                    Security model
                                </p>
                                <p className="mt-1">
                                    A one-time setup code is printed in the server terminal only
                                    after you continue.
                                </p>
                            </div>
                            <Button
                                className="w-full"
                                size="lg"
                                disabled={requestCode.isPending}
                                onClick={() => requestCode.mutate()}
                            >
                                {requestCode.isPending ? spinner : null}
                                Continue
                            </Button>
                        </div>
                    </GuestStep>
                )}

                {view === 'terminal' && (
                    <GuestStep key="terminal" direction={direction}>
                        <div className="flex flex-col gap-6">
                            <GuestHead title="Check the server terminal">
                                The setup code is printed in the server log. Copy it, then continue.
                            </GuestHead>
                            <div className="flex flex-col gap-3">
                                <Button size="lg" onClick={() => goTo('code')}>
                                    I have the code
                                </Button>
                                <Button
                                    variant="outline"
                                    size="lg"
                                    disabled={requestCode.isPending}
                                    onClick={() => requestCode.mutate()}
                                >
                                    {requestCode.isPending ? spinner : null}
                                    Print new code
                                </Button>
                                <Button variant="ghost" onClick={() => goTo('welcome')}>
                                    Back
                                </Button>
                            </div>
                        </div>
                    </GuestStep>
                )}

                {view === 'code' && (
                    <GuestStep key="code" direction={direction}>
                        <form
                            className="flex flex-col gap-6"
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (!verifyCode.isPending && setupCode.trim()) verifyCode.mutate();
                            }}
                        >
                            <GuestHead title="Enter the setup code" />
                            <Field id="bootstrap-code" label="Setup code">
                                <Input
                                    id="bootstrap-code"
                                    value={setupCode}
                                    onChange={(e) => setSetupCode(e.target.value.toUpperCase())}
                                    placeholder="ABC12345"
                                    autoComplete="off"
                                    className="font-mono"
                                />
                            </Field>
                            <div className="flex flex-col gap-3">
                                <Button
                                    type="submit"
                                    size="lg"
                                    disabled={verifyCode.isPending || !setupCode.trim()}
                                >
                                    {verifyCode.isPending ? spinner : null}
                                    Validate code
                                </Button>
                                <Button variant="ghost" onClick={() => goTo('terminal')}>
                                    Back
                                </Button>
                            </div>
                        </form>
                    </GuestStep>
                )}

                {view === 'details' && (
                    <GuestStep key="details" direction={direction}>
                        <form
                            className="flex flex-col gap-4"
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (!detailsDisabled) submitDetails.mutate();
                            }}
                        >
                            <GuestHead title="Administrator and email">
                                We send a code to the administrator through this mail server.
                            </GuestHead>
                            <Field id="bootstrap-admin-email" label="Administrator email">
                                <Input
                                    id="bootstrap-admin-email"
                                    type="email"
                                    value={adminEmail}
                                    onChange={(e) => setAdminEmail(e.target.value)}
                                    placeholder="admin@example.com"
                                />
                            </Field>
                            <Field id="bootstrap-smtp-host" label="SMTP host">
                                <Input
                                    id="bootstrap-smtp-host"
                                    value={smtpHost}
                                    onChange={(e) => setSmtpHost(e.target.value)}
                                    placeholder="smtp.example.com"
                                />
                            </Field>
                            <div className="grid grid-cols-2 gap-3">
                                <Field id="bootstrap-smtp-port" label="Port">
                                    <Input
                                        id="bootstrap-smtp-port"
                                        inputMode="numeric"
                                        value={smtpPort}
                                        onChange={(e) => setSmtpPort(e.target.value)}
                                    />
                                </Field>
                                <Field id="bootstrap-smtp-timeout" label="Timeout (ms)">
                                    <Input
                                        id="bootstrap-smtp-timeout"
                                        inputMode="numeric"
                                        value={smtpConnectionTimeoutMs}
                                        onChange={(e) => setSmtpConnectionTimeoutMs(e.target.value)}
                                    />
                                </Field>
                            </div>
                            <Field id="bootstrap-smtp-user" label="SMTP user">
                                <Input
                                    id="bootstrap-smtp-user"
                                    autoComplete="off"
                                    value={smtpUser}
                                    onChange={(e) => setSmtpUser(e.target.value)}
                                />
                            </Field>
                            <Field id="bootstrap-smtp-pass" label="SMTP password">
                                <Input
                                    id="bootstrap-smtp-pass"
                                    type="password"
                                    autoComplete="new-password"
                                    value={smtpPass}
                                    onChange={(e) => setSmtpPass(e.target.value)}
                                />
                            </Field>
                            <Field id="bootstrap-smtp-from" label="Send from">
                                <Input
                                    id="bootstrap-smtp-from"
                                    type="email"
                                    value={smtpFrom}
                                    onChange={(e) => setSmtpFrom(e.target.value)}
                                    placeholder="noreply@example.com"
                                />
                            </Field>
                            <fieldset className="grid grid-cols-2 gap-x-4 gap-y-3">
                                <legend className="mb-2 font-medium">Connection security</legend>
                                <TlsOption
                                    checked={smtpSecure}
                                    onChange={setSmtpSecure}
                                    label="Secure (SMTPS)"
                                />
                                <TlsOption
                                    checked={smtpRequireTLS}
                                    onChange={setSmtpRequireTLS}
                                    label="Require TLS"
                                />
                                <TlsOption
                                    checked={smtpIgnoreTLS}
                                    onChange={setSmtpIgnoreTLS}
                                    label="Ignore TLS"
                                />
                                <TlsOption
                                    checked={smtpTlsRejectUnauthorized}
                                    onChange={setSmtpTlsRejectUnauthorized}
                                    label="Reject bad certificates"
                                />
                            </fieldset>
                            <Field id="bootstrap-smtp-servername" label="TLS server name" optional>
                                <Input
                                    id="bootstrap-smtp-servername"
                                    value={smtpTlsServername}
                                    onChange={(e) => setSmtpTlsServername(e.target.value)}
                                    placeholder="smtp.example.com"
                                />
                            </Field>
                            <div className="mt-2 flex flex-col gap-3">
                                <Button type="submit" size="lg" disabled={detailsDisabled}>
                                    {submitDetails.isPending ? spinner : null}
                                    Save and send code
                                </Button>
                                <Button variant="ghost" onClick={() => goTo('code')}>
                                    Back
                                </Button>
                            </div>
                        </form>
                    </GuestStep>
                )}

                {view === 'otp' && (
                    <GuestStep key="otp" direction={direction}>
                        <div className="flex flex-col items-center gap-6">
                            <GuestHead title="Enter your code">
                                We sent a code to{' '}
                                <strong className="text-text">{adminEmail}</strong>.
                            </GuestHead>

                            <CodeBoxes value={otp} length={OTP_LENGTH} />

                            <p
                                className="flex min-h-5 items-center gap-2 text-text-2"
                                aria-live="polite"
                            >
                                {isVerifyOtpPending ? (
                                    <>
                                        <CircleNotchIcon
                                            className="size-4 animate-spin"
                                            aria-hidden
                                        />
                                        Verifying…
                                    </>
                                ) : null}
                            </p>

                            <VirtualNumericKeypad
                                onDigit={(digit) => {
                                    if (isVerifyOtpPending) return;
                                    setOtp((prev) =>
                                        prev.length >= OTP_LENGTH ? prev : `${prev}${digit}`
                                    );
                                }}
                                onDelete={() => {
                                    if (isVerifyOtpPending) return;
                                    setOtp((prev) => prev.slice(0, -1));
                                }}
                                disabled={isVerifyOtpPending}
                            />

                            <Button variant="ghost" onClick={() => goTo('details')}>
                                Back to details
                            </Button>
                            <KeyboardToggle className="text-text-2" />
                        </div>
                    </GuestStep>
                )}
            </AnimatePresence>
        </div>
    );
}

function TlsOption({
    checked,
    onChange,
    label
}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: string;
}) {
    return (
        <label className="flex items-center gap-2">
            <Checkbox checked={checked} onCheckedChange={(next) => onChange(next)} />
            {label}
        </label>
    );
}
