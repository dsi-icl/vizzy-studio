import { LockIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';

import { BackButton, HomeButton, StatusPage } from './StatusPage';

function coerceStatus(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed)) return parsed;
    }
    return null;
}

function getHttpStatus(error: unknown): number | null {
    if (!error || typeof error !== 'object') return null;
    const e = error as Record<string, unknown>;
    return (
        coerceStatus(e.status) ??
        coerceStatus(e.statusCode) ??
        coerceStatus(
            e.response && typeof e.response === 'object'
                ? (e.response as Record<string, unknown>).status
                : null
        )
    );
}

/** The page shown when a route fails to load (PLT-41): no access, a server problem, or an error. */
export function DefaultCatchBoundary({ error }: Readonly<ErrorComponentProps>) {
    const router = useRouter();
    const status = getHttpStatus(error);
    const message = error instanceof Error ? error.message : String(error);
    console.error(error);

    const retry = (
        <Button
            onClick={async () => {
                await router.invalidate();
            }}
        >
            Try again
        </Button>
    );

    if (status === 403 || message === 'Forbidden')
        return (
            <StatusPage
                icon={LockIcon}
                code="403"
                title="You do not have access to this page"
                body="Your role does not include it. Ask an administrator if you need it."
            >
                <BackButton variant="default" />
                <HomeButton />
            </StatusPage>
        );

    if (status !== null && status >= 500 && status <= 599)
        return (
            <StatusPage
                icon={WarningCircleIcon}
                code={String(status)}
                title="Vizzy could not load this page"
                body="The server had a temporary problem. Try again in a moment."
            >
                {retry}
                <BackButton />
            </StatusPage>
        );

    return (
        <StatusPage
            icon={WarningCircleIcon}
            title="Something went wrong"
            body="This page stopped working. Try again; if it keeps failing, tell an administrator what you were doing."
            detail={message}
        >
            {retry}
            <BackButton />
            <HomeButton />
        </StatusPage>
    );
}
