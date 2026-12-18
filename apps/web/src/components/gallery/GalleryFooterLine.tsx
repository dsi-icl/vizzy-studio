import { Link } from '@tanstack/react-router';

import { buildInfo } from '~/lib/buildInfo';

/**
 * The Gallery device's quiet footer line (decision 81, GAL-P113): copyright, the build, the legal
 * notices and About this screen, small and dim at the foot of the room.
 */
export function GalleryFooterLine({ onAbout }: { onAbout: () => void }) {
    const link = 'rounded-sm underline-offset-2 hover:text-text-2 hover:underline';
    return (
        <footer className="flex h-8 shrink-0 scrollbar-none items-center gap-1.5 overflow-x-auto px-gutter text-xs whitespace-nowrap text-text-3">
            <span>© 2026 Data Science Imperial</span>
            <span aria-hidden>·</span>
            <span>
                Build <code>{buildInfo.commitSha}</code>
            </span>
            <span aria-hidden>·</span>
            <Link to="/legal/privacy" className={link}>
                Privacy notice
            </Link>
            <span aria-hidden>·</span>
            <Link to="/legal/notices" className={link}>
                Third-party notices
            </Link>
            <span aria-hidden>·</span>
            <button type="button" className={link} onClick={onAbout}>
                About this screen
            </button>
        </footer>
    );
}
