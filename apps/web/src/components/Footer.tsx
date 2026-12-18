import { HeartIcon } from '@phosphor-icons/react';
import { Clock } from '@repo/ui/components/clock';
import { Link } from '@tanstack/react-router';

import { buildInfo } from '~/lib/buildInfo';

/**
 * The application footer (decision 70), kept as today on every desk page: copyright, the mail
 * link, the build, the legal notices and the clock. One 32 px line that scrolls sideways when
 * narrow. The Gallery device and the wall have none (see AppShell).
 */
export function Footer() {
    return (
        <footer className="flex h-8 shrink-0 scrollbar-none items-center gap-3 overflow-x-auto border-t border-line px-4 text-xs whitespace-nowrap text-text-2">
            <span className="flex-[1_0_auto]" title="By Florian Guitton">
                © 2026 Data Science Imperial · Built with{' '}
                <a
                    href="mailto:f.guitton@imperial.ac.uk"
                    aria-label="Email Florian Guitton"
                    className="rounded-sm"
                >
                    <HeartIcon weight="bold" className="inline size-3 align-[-1px]" />
                </a>{' '}
                at DSI · All rights reserved · Build <code>{buildInfo.commitSha}</code> ·{' '}
                <Link className="underline" to="/legal/privacy">
                    Privacy notice
                </Link>{' '}
                ·{' '}
                <Link className="underline" to="/legal/notices">
                    Third-party notices
                </Link>
            </span>
            <Clock />
        </footer>
    );
}
