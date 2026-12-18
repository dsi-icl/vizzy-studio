import { SwapIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { useState } from 'react';
import { toast } from 'sonner';

import { replaceAssetInEditor } from '~/lib/editorMediaPlacement';

import { AssetLibrary } from '../AssetLibrary';

/**
 * Replace… (decision 86): choose another image for an image, or another video for a video, from the
 * project's media or a new upload. The layer keeps its box, look, order, name and identity.
 */
export function ReplaceMedia({
    projectId,
    numericId,
    kind,
    disabled
}: {
    projectId: string;
    numericId: number;
    kind: 'image' | 'video';
    disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    return (
        <>
            <Button
                variant="outline"
                className="self-start"
                disabled={disabled}
                onClick={() => setOpen(true)}
            >
                <SwapIcon /> Replace…
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent size="lg">
                    <DialogHeader>
                        <DialogTitle>Replace with another {kind}</DialogTitle>
                    </DialogHeader>
                    <DialogBody>
                        <div
                            className="h-[60vh] overflow-hidden rounded-box border border-line"
                            aria-busy={busy}
                        >
                            <AssetLibrary
                                projectId={projectId}
                                mode="picker"
                                pickerFilter={kind}
                                pickerUpload
                                onSelectAsset={(asset) => {
                                    if (busy) return;
                                    setBusy(true);
                                    void replaceAssetInEditor({ numericId, assetId: asset.id })
                                        .then(() => setOpen(false))
                                        .catch((error: unknown) => {
                                            if (
                                                error instanceof Error &&
                                                error.name === 'AbortError'
                                            )
                                                return;
                                            toast.error(
                                                error instanceof Error
                                                    ? error.message
                                                    : 'Could not replace the file'
                                            );
                                        })
                                        .finally(() => setBusy(false));
                                }}
                            />
                        </div>
                    </DialogBody>
                </DialogContent>
            </Dialog>
        </>
    );
}
