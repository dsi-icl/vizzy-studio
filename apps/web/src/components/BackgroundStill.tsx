import { Button } from '@repo/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@repo/ui/components/dialog';
import { useEffect, useRef, useState } from 'react';

import type { SlideEvent } from '~/lib/slideNavigation';
import type { SlideProgram } from '~/lib/types';
import { workspace, type Tree } from '~/lib/workspaceClient';

import { WorkspaceFrame } from './WorkspaceFrame';

type Props = {
    source: string;
    program: SlideProgram;
    slideId: string;
    width: number;
    height: number;
    captured: boolean;
    onChange: (image?: ImageBitmap) => void;
};

// The sandbox can transfer pixels only. Keep the still outside the shared slide and undo history.
export function BackgroundStill({
    source,
    program,
    slideId,
    width,
    height,
    captured,
    onChange
}: Props) {
    // EditorSlate keys this component by slide, branch, program and geometry.
    // Equivalent bus snapshots must not restart the build and close an active capture port.
    const [placement] = useState(program);
    const [open, setOpen] = useState(false);
    const [preview, setPreview] = useState<SlideEvent>();
    const [error, setError] = useState('');
    const [ready, setReady] = useState(false);
    const [busy, setBusy] = useState(false);
    const host = useRef<HTMLDivElement>(null);
    const request = useRef<MessagePort | null>(null);
    const scale = Math.min(1, 960 / width, 540 / height);
    const layout = {
        columns: 1,
        rows: 1,
        screenWidth: Math.max(1, Math.round(width * scale)),
        screenHeight: Math.max(1, Math.round(height * scale))
    };

    useEffect(() => {
        if (!open) return;
        let live = true;
        async function build() {
            const tree = await workspace<Tree>(source, 'tree');
            const { hash, error } = await workspace<{ hash?: string; error?: string }>(
                source,
                'draft-build',
                'POST',
                {
                    version: tree.version
                }
            );
            if (!hash) throw Error(error ?? 'Preview unavailable');
            if (live)
                setPreview({
                    launchId: hash,
                    sequence: 1,
                    effectiveAt: Date.now(),
                    reason: 'mount',
                    previous: null,
                    current: {
                        id: slideId,
                        cue: placement.cue,
                        parameters: placement.parameters ?? {}
                    }
                });
        }
        void build().catch((e) => {
            if (live) setError(e.message);
        });
        return () => {
            live = false;
            request.current?.close();
            request.current = null;
        };
    }, [open, source, slideId, placement]);
    function capture() {
        const target = host.current?.querySelector('iframe')?.contentWindow;
        if (!target) return;
        const { port1, port2 } = new MessageChannel();
        request.current = port1;
        setBusy(true);
        const timeout = setTimeout(() => {
            if (request.current !== port1) return;
            port1.close();
            request.current = null;
            setBusy(false);
            setError('Capture timed out. Wait for the canvas to render and try again.');
        }, 5000);
        port1.onmessage = ({ data }) => {
            clearTimeout(timeout);
            port1.close();
            if (request.current !== port1) {
                if (data instanceof ImageBitmap) data.close();
                return;
            }
            request.current = null;
            setBusy(false);
            if (
                !(data instanceof ImageBitmap) ||
                !data.width ||
                !data.height ||
                data.width > 1280 ||
                data.height > 720
            ) {
                if (data instanceof ImageBitmap) data.close();
                setError(
                    'No visible content captured. Wait for the background to render and try again.'
                );
                return;
            }
            onChange(data);
            setOpen(false);
        };
        target.postMessage('capture-background', '*', [port2]);
    }
    return (
        <div className="flex items-center gap-2 border-b px-2 py-1 text-xs">
            <a
                className="underline"
                target="_blank"
                rel="noreferrer"
                href={
                    '/quarry/projects/' +
                    source.split(':')[0] +
                    '/source?entry=' +
                    encodeURIComponent('slide/' + program.name) +
                    (source.includes(':') ? '&branch=' + source.split(':')[1] : '')
                }
            >
                Edit source ↗
            </a>
            <span>
                {program.name} · {captured ? 'Static preview' : 'Programmable background'}
            </span>
            <Button
                size="xs"
                variant="outline"
                onClick={() => {
                    setReady(false);
                    setBusy(false);
                    setPreview(undefined);
                    setError('');
                    setOpen(true);
                }}
            >
                {captured ? 'Refresh still' : 'Preview background'}
            </Button>
            {captured && (
                <Button size="xs" variant="ghost" onClick={() => onChange()}>
                    Clear still
                </Button>
            )}
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="sm:max-w-[min(90vw,1024px)]">
                    <DialogTitle>Background preview · {program.name}</DialogTitle>
                    <DialogDescription>
                        Capture the current view for this editor session. Text and media are
                        approximate. Live wall state is excluded.
                    </DialogDescription>
                    {error && <p role="alert">{error}</p>}
                    {!preview && !error && <p>Building draft…</p>}
                    {preview && (
                        <div
                            ref={host}
                            className="mx-auto max-w-full overflow-hidden bg-black"
                            style={{ width: layout.screenWidth, aspectRatio: width / height }}
                        >
                            <WorkspaceFrame
                                project={source}
                                entry={'slide/' + program.name}
                                context={{ layout, col: 0, row: 0 }}
                                preview={preview.launchId}
                                slide={preview}
                                stillPreview
                                ready={() => setReady(true)}
                            />
                        </div>
                    )}
                    <Button disabled={!ready || busy} onClick={capture}>
                        Use preview still
                    </Button>
                </DialogContent>
            </Dialog>
        </div>
    );
}
