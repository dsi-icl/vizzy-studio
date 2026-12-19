import type { Icon } from '@phosphor-icons/react';
import { Button, buttonVariants } from '@repo/ui/components/button';
import { Link } from '@tanstack/react-router';

/**
 * A whole-page state in the design system (PLT-41): not found, no access, or an error. It fills
 * the space under the global bar, centred, with the status in mono, one sentence and its actions.
 */
export function StatusPage({
    icon: IconComponent,
    code,
    title,
    body,
    detail,
    children
}: {
    icon: Icon;
    code?: string;
    title: string;
    body: React.ReactNode;
    /** Technical detail, quiet and in mono. */
    detail?: string;
    children?: React.ReactNode;
}) {
    return (
        <main
            data-slot="status-page"
            className="flex min-h-full flex-1 flex-col items-center justify-center gap-4 px-gutter py-16 text-center text-text"
        >
            <IconComponent className="size-10 text-text-2" weight="light" aria-hidden />
            {code ? <p className="font-mono text-text-2">{code}</p> : null}
            <h1 className="text-title font-semibold">{title}</h1>
            <p className="max-w-110 text-body text-text-2">{body}</p>
            {detail ? (
                <p className="max-w-160 font-mono break-words whitespace-pre-wrap text-text-3">
                    {detail}
                </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center justify-center gap-3">{children}</div>
        </main>
    );
}

/** Back where the person came from, or the landing when there is no history. */
export function BackButton({ variant = 'outline' }: { variant?: 'default' | 'outline' }) {
    return (
        <Button
            variant={variant}
            onClick={() =>
                window.history.length > 1 ? window.history.back() : location.assign('/')
            }
        >
            Go back
        </Button>
    );
}

export function HomeButton() {
    return (
        <Link to="/" className={buttonVariants({ variant: 'ghost' })}>
            Home
        </Link>
    );
}
