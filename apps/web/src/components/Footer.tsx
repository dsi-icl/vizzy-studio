import { HeartIcon } from '@phosphor-icons/react';
import { Clock } from '@repo/ui/components/clock';

import { NewTabAnchor, NewTabLink } from '~/components/NewTabLink';
import { buildInfo } from '~/lib/buildInfo';

/**
 * The application footer (decision 70), kept as today on every desk page: copyright, the mail
 * link, the build, the legal notices and the clock. One 32 px line: when narrow the text scrolls
 * sideways and the clock stays in view. The Gallery device and the wall have none (see AppShell).
 */
export function Footer() {
    return (
        <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-line px-4 text-xs whitespace-nowrap text-text-2">
            <span
                className="min-w-0 flex-1 scrollbar-none overflow-x-auto"
                title="By Florian Guitton"
            >
                © 2026 Data Science Imperial · Built with{' '}
                <NewTabAnchor
                    href="mailto:f.guitton@imperial.ac.uk"
                    aria-label="Email Florian Guitton"
                    className="gap-0.5 rounded-sm align-[-1px]"
                >
                    <HeartIcon weight="bold" className="size-3" />
                </NewTabAnchor>{' '}
                at DSI · All rights reserved · Build <code>{buildInfo.commitSha}</code> ·{' '}
                <NewTabLink className="underline" to="/legal/privacy">
                    Privacy notice
                </NewTabLink>{' '}
                ·{' '}
                <NewTabLink className="underline" to="/legal/notices">
                    Third-party notices
                </NewTabLink>
            </span>
            <Clock />
        </footer>
    );
}
