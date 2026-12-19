import { LockIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { type ErrorComponentProps, useRouter } from '@tanstack/react-router';

import { serverErrorReference } from '~/lib/serverErrors';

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

/**
 * Which page a failure shows (PLT-41). The error's own message is never shown: it can carry paths,
 * queries or ids. A server failure shows its reference, under which the server logged the detail.
 */
export function errorPage(error: unknown) {
    const status = getHttpStatus(error);
    const message = error instanceof Error ? error.message : String(error);
    const kind =
        status === 403 || message === 'Forbidden'
            ? ('forbidden' as const)
            : status !== null && status >= 500 && status <= 599
              ? ('server' as const)
              : ('error' as const);
    return { kind, status, reference: serverErrorReference(error) };
}

/** The page shown when a route fails to load (PLT-41): no access, a server problem, or an error. */
export function DefaultCatchBoundary({ error }: Readonly<ErrorComponentProps>) {
    const router = useRouter();
    const { kind, status, reference } = errorPage(error);
    console.error(error);
    const detail = reference ? `Reference ${reference}` : undefined;

    const retry = (
        <Button
            onClick={async () => {
                await router.invalidate();
            }}
        >
            Try again
        </Button>
    );

    if (kind === 'forbidden')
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

    if (kind === 'server')
        return (
            <StatusPage
                icon={WarningCircleIcon}
                code={String(status)}
                title="Vizzy could not load this page"
                body="The server had a temporary problem. Try again in a moment."
                detail={detail}
            >
                {retry}
                <BackButton />
            </StatusPage>
        );

    return (
        <StatusPage
            icon={WarningCircleIcon}
            title="Something went wrong"
            body={
                reference
                    ? 'The server could not complete this request. Try again; if it keeps failing, give an administrator the reference below.'
                    : 'This page stopped working. Try again; if it keeps failing, tell an administrator what you were doing.'
            }
            detail={detail}
        >
            {retry}
            <BackButton />
            <HomeButton />
        </StatusPage>
    );
}
