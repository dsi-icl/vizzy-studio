'use client';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@repo/ui/components/dialog';
import { useRef } from 'react';

import { growTextLayer } from '~/lib/textLayerFit';

import { CollaborativeEditor } from './editor/CollaborativeEditor';

interface TextEditorDialogProps {
    layerId: number;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

export function TextEditorDialog({ layerId, open, onOpenChange }: TextEditorDialogProps) {
    const latestMeasuredHeightRef = useRef<number | null>(null);
    const openSyncDoneRef = useRef(false);
    const commitMeasuredHeight = (
        origin: 'editor:text_editor_open' | 'editor:text_editor_close',
        measured?: number
    ) => {
        const height = measured ?? latestMeasuredHeightRef.current;
        if (typeof window !== 'undefined' && height !== null)
            growTextLayer(layerId, height, origin);
    };

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                if (!nextOpen) {
                    commitMeasuredHeight('editor:text_editor_close');
                    openSyncDoneRef.current = false;
                }
                onOpenChange(nextOpen);
            }}
        >
            <DialogContent className="flex max-h-[95vh] max-w-fit flex-col gap-3 overflow-hidden p-4">
                <DialogTitle className="text-sm font-medium">Edit Text Layer</DialogTitle>
                <DialogDescription className="sr-only">Text Edit</DialogDescription>
                {open && (
                    <CollaborativeEditor
                        layerId={layerId}
                        onMeasuredHeight={(height) => {
                            latestMeasuredHeightRef.current = height;
                            if (open && !openSyncDoneRef.current) {
                                commitMeasuredHeight('editor:text_editor_open', height);
                                openSyncDoneRef.current = true;
                            }
                        }}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}
