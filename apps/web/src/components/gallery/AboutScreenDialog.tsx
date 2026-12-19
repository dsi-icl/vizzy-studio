import {
    CaretRightIcon,
    EnvelopeSimpleIcon,
    FileTextIcon,
    ShieldCheckIcon
} from '@phosphor-icons/react';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { WallGlyph, type WallGeometry } from '@repo/ui/components/wall-glyph';

import type { GalleryLegalNotice } from '~/components/gallery/GalleryLegalDialog';

const CONTACT = 'mailto:f.guitton@imperial.ac.uk';

/**
 * About this screen (decision 81): what this Gallery drives and the legal notices, reached from the
 * Gallery's footer line and its device menu (GAL-P113).
 */
export function AboutScreenDialog({
    open,
    onOpenChange,
    wallName,
    layout,
    onNotice
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The notices open over the Gallery, so the screen stays on its wall. */
    onNotice: (notice: GalleryLegalNotice) => void;
    wallName: string | null;
    layout: WallGeometry | null;
}) {
    const row =
        'flex h-touch items-center gap-3 rounded-ctl px-3 text-body text-text hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent';
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="sm">
                <DialogHeader>
                    <DialogTitle>About this screen</DialogTitle>
                </DialogHeader>
                <DialogBody className="flex flex-col gap-2">
                    <div className="mb-2 flex items-center gap-3 px-3">
                        {layout ? <WallGlyph wall={layout} size={5} /> : null}
                        <span className="text-ui text-text-2">
                            {wallName ? `Gallery for the ${wallName}` : 'Gallery'}
                        </span>
                    </div>
                    <button type="button" className={row} onClick={() => onNotice('privacy')}>
                        <ShieldCheckIcon className="size-5 text-text-2" />
                        <span className="flex-1">Privacy notice</span>
                        <CaretRightIcon className="size-4 text-text-3" />
                    </button>
                    <button type="button" className={row} onClick={() => onNotice('notices')}>
                        <FileTextIcon className="size-5 text-text-2" />
                        <span className="flex-1">Third-party notices</span>
                        <CaretRightIcon className="size-4 text-text-3" />
                    </button>
                    <a href={CONTACT} className={row}>
                        <EnvelopeSimpleIcon className="size-5 text-text-2" />
                        <span className="flex-1">Contact</span>
                        <CaretRightIcon className="size-4 text-text-3" />
                    </a>
                </DialogBody>
            </DialogContent>
        </Dialog>
    );
}
