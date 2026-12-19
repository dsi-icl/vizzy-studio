import type { GalleryLegalNotice } from '~/components/gallery/GalleryLegalDialog';
import { buildInfo } from '~/lib/buildInfo';

/**
 * The Gallery device's quiet footer line (decision 81, GAL-P113): copyright, the build, the legal
 * notices and About this screen, small and dim at the foot of the room. The notices open over the
 * Gallery, so the screen stays on its wall.
 */
export function GalleryFooterLine({
    onAbout,
    onNotice
}: {
    onAbout: () => void;
    onNotice: (notice: GalleryLegalNotice) => void;
}) {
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
            <button type="button" className={link} onClick={() => onNotice('privacy')}>
                Privacy notice
            </button>
            <span aria-hidden>·</span>
            <button type="button" className={link} onClick={() => onNotice('notices')}>
                Third-party notices
            </button>
            <span aria-hidden>·</span>
            <button type="button" className={link} onClick={onAbout}>
                About this screen
            </button>
        </footer>
    );
}
