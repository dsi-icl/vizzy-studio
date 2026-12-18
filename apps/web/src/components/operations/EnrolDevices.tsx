import { CameraIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { cn } from '@repo/ui/lib/utils';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { IDetectedBarcode } from '@yudiel/react-qr-scanner';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { $adminDevicesEnrollBySignature } from '~/server/admin.fns';
import { adminDevicesForWallQueryOptions, adminDevicesQueryOptions } from '~/server/admin.queries';

const Scanner = lazy(async () => {
    const [{ configureQrScannerWasm }, { Scanner: ScannerComponent }] = await Promise.all([
        import('~/lib/qrScannerWasm'),
        import('@yudiel/react-qr-scanner')
    ]);
    configureQrScannerWasm();
    return { default: ScannerComponent };
});

/**
 * A03/enrol: scan each screen's code with the camera to enrol it on this wall. Scanning stays on
 * until Done; camera permission problems say what to do (A03/enrol-blocked).
 */
export function EnrolDevicesDialog({
    wallId,
    wallName,
    open,
    onOpenChange
}: {
    wallId: string;
    wallName: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const queryClient = useQueryClient();
    const { data: allDevices = [] } = useQuery(adminDevicesQueryOptions());
    const scanDialogOpen = open;
    const [scanStatus, setScanStatus] = useState<string>('Ready to scan');
    const [cameraPermission, setCameraPermission] = useState<
        'unknown' | 'prompt' | 'granted' | 'denied'
    >('unknown');
    const [cameraReady, setCameraReady] = useState(false);
    const [scannerKey, setScannerKey] = useState(0);
    const [scanEvents, setScanEvents] = useState<Array<{ id: string; text: string; ok: boolean }>>(
        []
    );
    const [qrDetections, setQrDetections] = useState(0);
    const [qrDetectedFlash, setQrDetectedFlash] = useState(false);
    const seenPayloadsRef = useRef(new Set<string>());
    const processingRef = useRef(false);
    const qrFlashTimeoutRef = useRef<number | null>(null);

    useEffect(() => {
        if (!scanDialogOpen) return;
        setScanStatus('Checking camera access…');
        setCameraPermission('unknown');
        setCameraReady(false);
        seenPayloadsRef.current.clear();
        setScanEvents([]);
        setQrDetections(0);
        setQrDetectedFlash(false);

        void (async () => {
            try {
                const permissionsApi = (navigator as any).permissions;
                if (!permissionsApi?.query) {
                    setScanStatus('Allow camera access to scan the codes on the screens.');
                    return;
                }

                const permission = await permissionsApi.query({ name: 'camera' });
                const nextState = permission.state as 'prompt' | 'granted' | 'denied';
                setCameraPermission(nextState);

                if (nextState === 'granted') {
                    setScanStatus('Scanning. Move from screen to screen.');
                    setCameraReady(true);
                } else if (nextState === 'prompt') {
                    setScanStatus('Choose Turn on camera to continue.');
                } else {
                    setScanStatus(
                        'Camera access is blocked. Allow the camera in the browser, then try again.'
                    );
                }
            } catch {
                setScanStatus('Choose Turn on camera to continue.');
            }
        })();
    }, [scanDialogOpen]);

    useEffect(
        () => () => {
            if (qrFlashTimeoutRef.current != null) {
                window.clearTimeout(qrFlashTimeoutRef.current);
                qrFlashTimeoutRef.current = null;
            }
        },
        []
    );

    const requestCameraPermission = async () => {
        setScanStatus('Asking for camera access…');
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false
            });
            for (const track of stream.getTracks()) track.stop();
            setCameraPermission('granted');
            setCameraReady(true);
            setScanStatus('Scanning. Move from screen to screen.');
            setScannerKey((current) => current + 1);
        } catch (error: any) {
            const errorName = error?.name ?? '';
            if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
                setCameraPermission('denied');
                setCameraReady(false);
                setScanStatus(
                    'Camera access is blocked. Allow the camera in the browser, then try again.'
                );
                return;
            }
            setCameraReady(false);
            setScanStatus(
                'The camera is not available. Check the browser permission and try again.'
            );
        }
    };

    const pushEvent = (text: string, ok: boolean) => {
        setScanEvents((prev) =>
            [{ id: `${Date.now()}-${Math.random()}`, text, ok }, ...prev].slice(0, 20)
        );
    };

    const signalQrDetected = () => {
        setQrDetections((current) => current + 1);
        setQrDetectedFlash(true);
        if (qrFlashTimeoutRef.current != null) {
            window.clearTimeout(qrFlashTimeoutRef.current);
        }
        qrFlashTimeoutRef.current = window.setTimeout(() => {
            setQrDetectedFlash(false);
            qrFlashTimeoutRef.current = null;
        }, 1200);
    };

    const parsePayload = (raw: string) => {
        try {
            const parsed = JSON.parse(raw) as {
                did?: string;
                sig?: string;
            };
            const id = parsed.did;
            const signature = parsed.sig;
            if (typeof id !== 'string' || typeof signature !== 'string') {
                return null;
            }
            return {
                id,
                signature
            } as const;
        } catch {
            return null;
        }
    };

    const handleScan = async (detectedCodes: IDetectedBarcode[]) => {
        if (!scanDialogOpen || processingRef.current) return;
        if (cameraPermission !== 'granted' && cameraPermission !== 'prompt') return;

        for (const detection of detectedCodes) {
            const raw = detection.rawValue?.trim();
            if (!raw || seenPayloadsRef.current.has(raw)) continue;
            seenPayloadsRef.current.add(raw);
            signalQrDetected();
            setScanStatus('Code found. Checking it…');
            const payload = parsePayload(raw);
            if (!payload) {
                setScanStatus('This code is not a Vizzy enrolment code.');
                pushEvent('Skipped: not a Vizzy enrolment code', false);
                continue;
            }
            const knownDevice = (
                allDevices as Array<{ id: string; kind?: 'wall' | 'gallery' | 'controller' }>
            ).find((d) => d.id === payload.id);
            if (!knownDevice) {
                setScanStatus('Code found, but this device has not connected to Vizzy yet.');
                pushEvent(`Failed ${payload.id.slice(0, 8)}…: unknown device`, false);
                continue;
            }
            const kind = knownDevice.kind;
            if (!kind) {
                setScanStatus('Code found, but the device did not say what it is.');
                pushEvent(`Failed ${payload.id.slice(0, 8)}…: missing device kind`, false);
                continue;
            }

            processingRef.current = true;
            try {
                setScanStatus(`Enrolling ${payload.id.slice(0, 8)}…`);
                await $adminDevicesEnrollBySignature({
                    data: {
                        id: payload.id,
                        signature: payload.signature,
                        kind,
                        wallId
                    }
                });
                await Promise.all([
                    queryClient.invalidateQueries({
                        queryKey: adminDevicesForWallQueryOptions(wallId).queryKey
                    }),
                    queryClient.invalidateQueries({ queryKey: ['admin', 'devices'] }),
                    queryClient.invalidateQueries({ queryKey: ['admin', 'walls'] })
                ]);
                pushEvent(`Enrolled ${payload.id.slice(0, 8)}…`, true);
                setScanStatus('Enrolled. Keep scanning.');
                toast.success(`Device ${payload.id.slice(0, 8)}… enrolled`);
            } catch (error: any) {
                setScanStatus('Could not enrol. Keep scanning.');
                pushEvent(
                    `Failed ${payload.id.slice(0, 8)}…: ${error?.message ?? 'Unknown error'}`,
                    false
                );
            } finally {
                processingRef.current = false;
            }
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="md">
                <DialogHeader>
                    <DialogTitle>Enrol devices on {wallName}</DialogTitle>
                </DialogHeader>
                <DialogBody>
                    <DialogDescription>
                        Point the camera at the code on each screen, controller or Gallery tablet.
                        Scanning stays on until you choose Done.
                    </DialogDescription>
                    <div className="overflow-hidden rounded-box border border-line bg-stage text-on-stage-2">
                        {cameraReady ? (
                            <Suspense
                                fallback={
                                    <div className="flex h-80 w-full items-center justify-center">
                                        Starting the scanner…
                                    </div>
                                }
                            >
                                <Scanner
                                    key={scannerKey}
                                    onScan={(codes) => void handleScan(codes)}
                                    onError={(error: any) => {
                                        const errorName = error?.name ?? '';
                                        if (
                                            errorName === 'NotAllowedError' ||
                                            errorName === 'PermissionDeniedError'
                                        ) {
                                            setCameraPermission('denied');
                                            setCameraReady(false);
                                            setScanStatus(
                                                'Camera access is blocked. Allow the camera in the browser, then try again.'
                                            );
                                            return;
                                        }
                                        setScanStatus(
                                            'The camera is not available. Check the browser permission and try again.'
                                        );
                                    }}
                                    constraints={{ facingMode: { ideal: 'environment' } }}
                                    formats={['qr_code']}
                                    sound={false}
                                    paused={!open || cameraPermission === 'denied'}
                                    scanDelay={250}
                                    classNames={{
                                        container: 'h-80 w-full',
                                        video: 'h-80 w-full object-cover'
                                    }}
                                />
                            </Suspense>
                        ) : (
                            <div className="flex h-80 w-full flex-col items-center justify-center gap-2">
                                <CameraIcon className="size-7" aria-hidden />
                                The camera is off.
                            </div>
                        )}
                    </div>
                    <p role="status" className="text-text-2">
                        {scanStatus}
                    </p>
                    <div className="flex items-center justify-between rounded-ctl border border-line px-3 py-2">
                        <span className="flex items-center gap-2">
                            <span
                                aria-hidden
                                className={cn(
                                    'size-2 rounded-full',
                                    qrDetectedFlash ? 'bg-accent' : 'bg-line-3'
                                )}
                            />
                            <span className={qrDetectedFlash ? 'font-medium' : 'text-text-2'}>
                                {qrDetectedFlash ? 'Code found' : 'Waiting for a code'}
                            </span>
                        </span>
                        <span className="text-text-2">Found: {qrDetections}</span>
                    </div>
                    <ul className="max-h-40 overflow-auto rounded-ctl border border-line p-2">
                        {scanEvents.length === 0 ? (
                            <li className="text-text-2">Nothing scanned yet.</li>
                        ) : (
                            scanEvents.map((event) => (
                                <li
                                    key={event.id}
                                    className={event.ok ? 'text-text' : 'font-medium text-err'}
                                >
                                    {event.text}
                                </li>
                            ))
                        )}
                    </ul>
                </DialogBody>
                <DialogFooter>
                    {!cameraReady && cameraPermission !== 'denied' ? (
                        <Button variant="outline" onClick={() => void requestCameraPermission()}>
                            Turn on camera
                        </Button>
                    ) : null}
                    {cameraPermission === 'denied' ? (
                        <Button variant="outline" onClick={() => void requestCameraPermission()}>
                            Try the camera again
                        </Button>
                    ) : null}
                    <Button onClick={() => onOpenChange(false)}>Done</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
