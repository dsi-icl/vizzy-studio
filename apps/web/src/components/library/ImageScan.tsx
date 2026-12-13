import { ScanIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Dialog, DialogContent, DialogTitle } from '@repo/ui/components/dialog';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { StaffFilters } from '~/lib/projectLibrary';
import { $libraryMatchingIds, $scanLibraryImages } from '~/server/projectLibrary.fns';

export function ImageScan({
    filters,
    selected,
    all,
    search
}: {
    filters: StaffFilters;
    selected: Set<string>;
    all: boolean;
    search: () => void;
}) {
    const [open, setOpen] = useState(false);
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState('');
    const [error, setError] = useState('');
    const stop = useRef(false);
    const client = useQueryClient();
    useEffect(
        () => () => {
            stop.current = true;
        },
        []
    );
    async function start() {
        setRunning(true);
        setProgress('Finding accessible slides…');
        setError('');
        stop.current = false;
        let scanned = 0,
            cached = 0,
            skipped = 0,
            failed = 0,
            withText = 0;
        try {
            const targets =
                selected.size && !all
                    ? [...selected]
                    : await $libraryMatchingIds({
                          data: all ? filters : { ...filters, q: undefined, scope: undefined }
                      });
            for (let i = 0; i < targets.length && !stop.current; i += 20) {
                const ids = targets.slice(i, i + 20);
                let after: string | undefined;
                do {
                    setProgress(
                        'Checking projects ' +
                            (i + 1) +
                            '–' +
                            (i + ids.length) +
                            ' of ' +
                            targets.length +
                            ' · ' +
                            scanned +
                            ' scanned · ' +
                            cached +
                            ' cached'
                    );
                    const batch = await $scanLibraryImages({
                        data: { ids, archived: !!filters.archived, after }
                    });
                    scanned += batch.scanned;
                    cached += batch.cached;
                    skipped += batch.skipped;
                    failed += batch.failed;
                    withText += batch.withText;
                    after = batch.next;
                } while (after && !stop.current);
            }
            setProgress(
                (stop.current ? 'Stopped. ' : '') +
                    (scanned + failed + cached + skipped
                        ? scanned +
                          ' scanned · ' +
                          withText +
                          ' with new text · ' +
                          cached +
                          ' cached · ' +
                          skipped +
                          ' skipped · ' +
                          failed +
                          ' failed'
                        : 'No supported images found.')
            );
            if (failed)
                setError('Some files could not be read. Check their availability, then retry.');
        } catch (e) {
            setProgress('');
            setError(e instanceof Error ? e.message : 'Could not complete the scan.');
        } finally {
            setRunning(false);
            await client.invalidateQueries({ queryKey: ['staffLibrary'] });
        }
    }
    return (
        <>
            <Button
                variant="outline"
                size="sm"
                onClick={() => {
                    setProgress('');
                    setError('');
                    setOpen(true);
                }}
            >
                <ScanIcon />
                Scan existing images
            </Button>
            <Dialog
                open={open}
                onOpenChange={(value) => {
                    if (!running) setOpen(value);
                }}
            >
                <DialogContent className="w-[min(94vw,450px)] space-y-4 p-6 text-sm">
                    <DialogTitle>Scan existing images</DialogTitle>
                    <p>
                        {all
                            ? 'Scan all matching projects.'
                            : selected.size
                              ? 'Scan ' + selected.size + ' selected projects.'
                              : 'Scan projects in the current filters, ignoring the search text and scope.'}{' '}
                        Only accessible slides in current drafts and published versions are
                        included.
                    </p>
                    <p className="text-muted-foreground">
                        New images are scanned automatically. Use this for earlier uploads or missed
                        scans. Large and tiled images are skipped. Images without clear text are
                        fine.
                    </p>
                    {progress && (
                        <output className="block rounded-lg border bg-muted/40 p-3">
                            {progress}
                        </output>
                    )}
                    {error && <div role="alert">{error}</div>}
                    <div className="flex flex-wrap justify-end gap-2">
                        {running ? (
                            <Button
                                variant="outline"
                                onClick={() => {
                                    stop.current = true;
                                    setProgress('Stopping after the current batch…');
                                }}
                            >
                                Stop after batch
                            </Button>
                        ) : (
                            <>
                                <Button variant="ghost" onClick={() => setOpen(false)}>
                                    Close
                                </Button>
                                {(!progress || error) && (
                                    <Button onClick={() => void start()}>
                                        {error ? 'Retry scan' : 'Start scan'}
                                    </Button>
                                )}
                                {progress && (
                                    <Button
                                        onClick={() => {
                                            setOpen(false);
                                            search();
                                        }}
                                    >
                                        Search image text
                                    </Button>
                                )}
                            </>
                        )}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
