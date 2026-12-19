import { Link } from '@tanstack/react-router';

import { buildInfo } from '~/lib/buildInfo';

/**
 * The Gallery device's quiet footer line (decision 81, GAL-P113): copyright, the build, the legal
 * notices and About this screen, small and dim at the foot of the room.
 */
export function GalleryFooterLine({ onAbout }: { onAbout: () => void }) {
    const link = 'rounded-sm underline-offset-2 hover:text-text-2 hover:underline';
    return (
        // On a phone the line wraps rather than clipping its links.
        <footer className="flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-gutter py-2 text-xs whitespace-nowrap text-text-3 max-sm:justify-center sm:h-8 sm:py-0">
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
