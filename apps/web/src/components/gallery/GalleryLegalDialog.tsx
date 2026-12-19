import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';

import { PRIVACY_NOTICE_UPDATED, PrivacyNotice } from '~/components/legal/PrivacyNotice';
import { ThirdPartyNotices } from '~/components/legal/ThirdPartyNotices';

export type GalleryLegalNotice = 'privacy' | 'notices';

const titles: Record<GalleryLegalNotice, string> = {
    privacy: 'Privacy notice',
    notices: 'Third-party notices'
};

/**
 * The legal notices over a Gallery screen. The screen never leaves its wall's Gallery to show
 * them, so closing the overlay is the way back.
 */
export function GalleryLegalDialog({
    notice,
    onClose
}: {
    notice: GalleryLegalNotice | null;
    onClose: () => void;
}) {
    return (
        <Dialog open={notice !== null} onOpenChange={(open) => !open && onClose()}>
            <DialogContent size="lg" className="select-text">
                {notice ? (
                    <>
                        <DialogHeader>
                            <DialogTitle>{titles[notice]}</DialogTitle>
                            {notice === 'privacy' ? (
                                <p className="text-ui text-text-2">{PRIVACY_NOTICE_UPDATED}</p>
                            ) : null}
                        </DialogHeader>
                        <DialogBody>
                            {notice === 'privacy' ? <PrivacyNotice /> : <ThirdPartyNotices />}
                        </DialogBody>
                    </>
                ) : null}
            </DialogContent>
        </Dialog>
    );
}
