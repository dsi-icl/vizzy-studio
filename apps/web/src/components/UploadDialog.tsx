import {
    ClockIcon,
    DeviceMobileIcon,
    CircleNotchIcon,
    UploadSimpleIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger
} from '@repo/ui/components/dialog';
import { Switch } from '@repo/ui/components/switch';
import { cn } from '@repo/ui/lib/utils';
import Uppy from '@uppy/core';
import Tus from '@uppy/tus';
import QRCode from 'qrcode';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { UploadFolderField, type MediaFolders } from '~/components/media/MediaFolders';
import { PUBLIC_ASSET_PROJECT_ID } from '~/lib/constants';
import { transferLabel } from '~/lib/mediaUtils';
import { enableUploadRecovery, scrubInsecureTusResumeEntries } from '~/lib/tusClient';
import { $createUploadToken, $revokeUploadToken } from '~/server/projects.fns';

interface UploadDialogProps {
    projectId: string;
    trigger: React.ReactNode;
    onUploadComplete?: () => void;
    createTokenFn?: (projectId: string) => Promise<{ token: string; expiresAt: number }>;
    /** The library's folders, for the Folder choice; files go in `folder` unless changed. */
    folders?: MediaFolders;
    folder?: string;
}

interface FileProgress {
    id: string;
    name: string;
    progress: number;
    receipt?: string;
    status: 'uploading' | 'complete' | 'error' | 'cancelled';
}

// Keep a transfer alive if its dialog is removed while the request is in flight.
const backgroundUploaders = new Set<Uppy>();

function isWoff2File(file: File): boolean {
    return (
        file.type === 'font/woff2' ||
        file.name.toLowerCase().endsWith('.woff2') ||
        file.type === 'application/font-woff2'
    );
}

function isSvgFile(file: File): boolean {
    return file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
}

export function UploadDialog(props: UploadDialogProps) {
    // Keep callbacks and in-flight transfers bound to their original project.
    return <ProjectUploadDialog key={props.projectId} {...props} />;
}

function ProjectUploadDialog({
    projectId,
    trigger,
    onUploadComplete,
    createTokenFn,
    folders,
    folder: initialFolder = ''
}: UploadDialogProps) {
    const [open, setOpen] = useState(false);
    const [folder, setFolder] = useState(initialFolder);
    const [token, setToken] = useState<string | null>(null);
    const [tokenExpiresAt, setTokenExpiresAt] = useState<number>(0);
    const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
    const [timeLeft, setTimeLeft] = useState('');
    const [files, setFiles] = useState<FileProgress[]>([]);
    const [keepOriginal, setKeepOriginal] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const uppyRef = useRef<Uppy | null>(null);
    const onUploadCompleteRef = useRef(onUploadComplete);
    const createTokenFnRef = useRef(createTokenFn);
    const openRef = useRef(false);
    const mountedRef = useRef(true);
    const tokensToReleaseRef = useRef(new Set<string>());

    useEffect(() => {
        onUploadCompleteRef.current = onUploadComplete;
        createTokenFnRef.current = createTokenFn;
    }, [onUploadComplete, createTokenFn]);

    const releaseToken = useCallback((tokenToRelease: string) => {
        const release = $revokeUploadToken({ data: { token: tokenToRelease, releaseOnly: true } });
        void release.catch(() => {});
    }, []);

    const hasPendingUploads = useCallback(() => {
        const uppy = uppyRef.current;
        return Boolean(
            uppy &&
            Object.values(uppy.getState().files).some(
                (file) => !file.progress?.uploadComplete && !file.error
            )
        );
    }, []);

    const cleanupFinishedUploads = useCallback(() => {
        if (hasPendingUploads()) return;
        for (const oldToken of tokensToReleaseRef.current) releaseToken(oldToken);
        tokensToReleaseRef.current.clear();
        const uppy = uppyRef.current;
        if (uppy) backgroundUploaders.delete(uppy);
        if (!openRef.current || !mountedRef.current) {
            uppyRef.current = null;
            uppy?.destroy();
            if (mountedRef.current) setFiles([]);
        }
    }, [hasPendingUploads, releaseToken]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            openRef.current = false;
            cleanupFinishedUploads();
        };
    }, [cleanupFinishedUploads]);

    // Create upload token when dialog opens
    useEffect(() => {
        if (!open) return;

        let cancelled = false;
        let issuedToken: string | undefined;
        const tokensToRelease = tokensToReleaseRef.current;
        const create = createTokenFnRef.current
            ? createTokenFnRef.current(projectId)
            : $createUploadToken({ data: { projectId } });

        create
            .then((result) => {
                issuedToken = result.token;
                if (cancelled) {
                    releaseToken(result.token);
                    return null;
                }
                setToken(result.token);
                setTokenExpiresAt(result.expiresAt);

                const url = `${window.location.origin}/upload/${projectId}?token=${result.token}`;
                return QRCode.toDataURL(url, {
                    width: 240,
                    // Dark on light with a quiet zone, as phone cameras read best.
                    margin: 2,
                    errorCorrectionLevel: 'L'
                });
            })
            .then((dataUrl) => {
                if (!cancelled) setQrDataUrl(dataUrl);
            })
            .catch((error: any) => {
                if (cancelled) return;
                toast.error(error?.message ?? 'Failed to create upload token');
                setToken(null);
                setQrDataUrl(null);
            });
        return () => {
            cancelled = true;
            if (issuedToken) tokensToRelease.add(issuedToken);
            cleanupFinishedUploads();
            if (mountedRef.current) {
                setToken(null);
                setTokenExpiresAt(0);
                setQrDataUrl(null);
            }
        };
    }, [open, projectId, cleanupFinishedUploads, releaseToken]);

    // Countdown timer
    useEffect(() => {
        if (!tokenExpiresAt) return;
        const tick = () => {
            const remaining = Math.max(0, tokenExpiresAt - Date.now());
            const mins = Math.floor(remaining / 60000);
            const secs = Math.floor((remaining % 60000) / 1000);
            setTimeLeft(`${mins}:${secs.toString().padStart(2, '0')}`);

            if (remaining <= 0) {
                setToken(null);
                setQrDataUrl(null);
                setTimeLeft('Expired');
            }
        };
        tick();
        const id = setInterval(tick, 1000);
        return () => clearInterval(id);
    }, [tokenExpiresAt]);

    const uploadFiles = useCallback(
        (selectedFiles: File[], data = false) => {
            if (selectedFiles.length === 0) return;
            if (!token) {
                toast.error('Reopen the dialog to get a new upload link.');
                return;
            }
            scrubInsecureTusResumeEntries();

            let uppy = uppyRef.current;
            const shouldAttachHandlers = !uppy;
            if (!uppy) {
                uppy = new Uppy({
                    restrictions: { minFileSize: 1 }
                }).use(Tus, {
                    endpoint: '/api/uploads/',
                    chunkSize: 5 * 1024 * 1024,
                    // Avoid reusing stale absolute upload URLs from previous sessions
                    // (e.g. cached http:// links after moving behind HTTPS).
                    storeFingerprintForResuming: false,
                    removeFingerprintOnSuccess: true
                });
                enableUploadRecovery(uppy);
            }
            uppyRef.current = uppy;

            if (shouldAttachHandlers) {
                uppy.on('upload-progress', (file, progress) => {
                    if (!file || !uppyRef.current?.getFile(file.id) || !progress.bytesTotal) return;
                    const pct = Math.round((progress.bytesUploaded / progress.bytesTotal) * 100);
                    if (mountedRef.current)
                        setFiles((prev) =>
                            prev.map((f) =>
                                f.id === file.id && f.status === 'uploading'
                                    ? { ...f, progress: pct }
                                    : f
                            )
                        );
                });

                uppy.on('upload-success', (file, response) => {
                    if (!file || !uppyRef.current?.getFile(file.id)) return;
                    if (mountedRef.current)
                        setFiles((prev) =>
                            prev.map((f) =>
                                f.id === file.id && f.status === 'uploading'
                                    ? {
                                          ...f,
                                          progress: 100,
                                          status: 'complete',
                                          receipt: transferLabel(response.body)
                                      }
                                    : f
                            )
                        );
                });

                uppy.on('upload-error', (file, error) => {
                    if (!file || !uppyRef.current?.getFile(file.id)) return;
                    if (mountedRef.current)
                        setFiles((prev) =>
                            prev.map((f) =>
                                f.id === file.id && f.status === 'uploading'
                                    ? { ...f, status: 'error' }
                                    : f
                            )
                        );
                    const message = error instanceof Error ? error.message : 'Upload failed';
                    toast.error(`${file.name}: ${message}`);
                });

                uppy.on('complete', (result) => {
                    const failed = result.failed?.length ?? 0;
                    const successful = result.successful?.length ?? 0;
                    if (successful === 0 && failed === 0) {
                        cleanupFinishedUploads();
                        return;
                    }
                    if (successful > 0) onUploadCompleteRef.current?.();
                    if (failed > 0) {
                        toast.error(
                            successful > 0
                                ? `${successful} uploaded, ${failed} failed`
                                : `Upload failed (${failed} file${failed === 1 ? '' : 's'})`
                        );
                    } else {
                        toast.success('Transfer complete. Check Media for processing status.');
                    }
                    cleanupFinishedUploads();
                });
            }

            const newEntries: FileProgress[] = [];

            for (const file of selectedFiles) {
                try {
                    if (
                        !data &&
                        !file.type.startsWith('image/') &&
                        !file.type.startsWith('video/') &&
                        !isSvgFile(file) &&
                        !isWoff2File(file)
                    )
                        throw Error('Select Upload data files for other formats');
                    const id = uppy.addFile({
                        name: file.name,
                        type: file.type,
                        data: file,
                        meta: {
                            projectId,
                            uploadToken: token,
                            ...(keepOriginal && !data ? { keepVideoOriginal: 'yes' } : {}),
                            ...(folder ? { folder } : {}),
                            ...(data ? { kind: 'data' } : {})
                        }
                    });
                    newEntries.push({ id, name: file.name, progress: 0, status: 'uploading' });
                } catch (e: any) {
                    toast.error(e.message);
                }
            }

            if (newEntries.length === 0) return;
            setFiles((prev) => [
                ...prev.filter((entry) => !newEntries.some((file) => file.id === entry.id)),
                ...newEntries
            ]);
            backgroundUploaders.add(uppy);
            void uppy.upload().catch((error: unknown) => {
                // A failed resume lookup can reject before Uppy emits file events.
                const failed = new Set(
                    newEntries
                        .map((f) => f.id)
                        .filter(
                            (id) => uppy.getFile(id) && !uppy.getFile(id).progress.uploadComplete
                        )
                );
                if (!failed.size) return;
                for (const id of failed) uppy.removeFile(id);
                if (mountedRef.current)
                    setFiles((prev) =>
                        prev.map((f) =>
                            failed.has(f.id) && f.status === 'uploading'
                                ? { ...f, status: 'error' }
                                : f
                        )
                    );
                toast.error(error instanceof Error ? error.message : 'Could not start the upload.');
                cleanupFinishedUploads();
            });
        },
        [projectId, token, keepOriginal, folder, cleanupFinishedUploads]
    );

    const cancelUpload = useCallback(
        (id: string) => {
            const uppy = uppyRef.current;
            if (!uppy?.getFile(id)) return;
            uppy.removeFile(id);
            setFiles((prev) =>
                prev.map((file) => (file.id === id ? { ...file, status: 'cancelled' } : file))
            );
            cleanupFinishedUploads();
        },
        [cleanupFinishedUploads]
    );

    const handleDrop = useCallback(
        (e: React.DragEvent) => {
            e.preventDefault();
            setDragOver(false);
            const droppedFiles = Array.from(e.dataTransfer.files).filter(
                (f) =>
                    f.type.startsWith('image/') ||
                    isSvgFile(f) ||
                    f.type.startsWith('video/') ||
                    isWoff2File(f)
            );
            uploadFiles(droppedFiles);
        },
        [uploadFiles]
    );

    function chooseFiles(data: boolean) {
        const field = fileInputRef.current;
        if (!field) return;
        field.accept = data ? '' : 'image/*,.svg,video/*,.woff2';
        field.click();
    }

    const handleFileInput = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            if (e.target.files?.length) {
                uploadFiles(Array.from(e.target.files), e.target.accept === '');
                e.target.value = '';
            }
        },
        [uploadFiles]
    );

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                openRef.current = nextOpen;
                if (!nextOpen) setKeepOriginal(false);
                if (nextOpen) setFolder(initialFolder);
                setOpen(nextOpen);
            }}
        >
            <DialogTrigger nativeButton={false} render={<div />}>
                {trigger}
            </DialogTrigger>
            <DialogContent size="lg">
                <DialogHeader>
                    <DialogTitle>Upload media</DialogTitle>
                </DialogHeader>
                <DialogBody className="grid gap-6 sm:grid-cols-2">
                    <section
                        aria-label="From your phone"
                        className="flex flex-col items-center gap-3 text-center"
                    >
                        <p className="flex items-center gap-2 font-semibold">
                            <DeviceMobileIcon className="size-4" /> From your phone
                        </p>
                        {qrDataUrl ? (
                            <img
                                src={qrDataUrl}
                                alt="Code for uploading from a phone"
                                loading="eager"
                                fetchPriority="high"
                                decoding="async"
                                className="rounded-box border border-line"
                                width={176}
                                height={176}
                            />
                        ) : (
                            <div className="flex size-44 items-center justify-center rounded-box border border-line">
                                <CircleNotchIcon className="size-6 animate-spin text-text-2" />
                            </div>
                        )}
                        <p className="text-text-2">
                            Point your phone&rsquo;s camera at the code, then choose photos and
                            videos. They arrive in this project.
                        </p>
                        {token && (
                            <p className="flex items-center gap-1.5 text-text-2">
                                <ClockIcon className="size-4" /> Works for this project only, for{' '}
                                {timeLeft} more
                            </p>
                        )}
                        {!token && tokenExpiresAt > 0 && (
                            <p role="alert" className="text-err">
                                This code has expired. Uploads already started carry on. Close and
                                open Upload again for a new code.
                            </p>
                        )}
                    </section>

                    <section aria-label="From this computer" className="flex flex-col gap-3">
                        {folders && (
                            <UploadFolderField
                                manager={folders}
                                value={folder}
                                onChange={setFolder}
                            />
                        )}
                        <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            accept="image/*,.svg,video/*,.woff2"
                            className="hidden"
                            onChange={handleFileInput}
                        />
                        <button
                            type="button"
                            onClick={() => chooseFiles(false)}
                            onDragOver={(e) => {
                                e.preventDefault();
                                setDragOver(true);
                            }}
                            onDragLeave={() => setDragOver(false)}
                            onDrop={handleDrop}
                            className={cn(
                                'flex min-h-40 flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-box border-2 border-dashed p-4 transition-colors',
                                dragOver
                                    ? 'border-accent bg-accent-bg'
                                    : 'border-line-2 hover:border-accent'
                            )}
                        >
                            <UploadSimpleIcon className="size-8 text-text-2" />
                            <span className="font-semibold">Drop files or choose</span>
                            <span className="text-text-2">Images, videos and WOFF2 fonts</span>
                        </button>
                        {!createTokenFn && (
                            <div className="flex items-center gap-3">
                                <Switch
                                    id="upload-keep-original"
                                    checked={keepOriginal}
                                    onCheckedChange={setKeepOriginal}
                                />
                                <label htmlFor="upload-keep-original">
                                    Keep video originals for later encoding (uses more storage)
                                </label>
                            </div>
                        )}
                        {projectId !== PUBLIC_ASSET_PROJECT_ID && (
                            <Button
                                variant="outline"
                                className="h-auto flex-col items-start gap-0 py-2 text-left"
                                onClick={() => chooseFiles(true)}
                            >
                                Upload data files
                                <span className="font-normal text-text-2">
                                    Any format, up to 2 GiB each, for code
                                </span>
                            </Button>
                        )}
                        {files.some((f) => f.status === 'uploading') && (
                            <p className="text-text-2">
                                You can close this. Keep this tab open until uploads finish.
                            </p>
                        )}
                        {files.length > 0 && (
                            <ul
                                aria-label="Uploads"
                                className="flex max-h-40 flex-col gap-1.5 overflow-y-auto"
                            >
                                {files.map((f) => (
                                    <li key={f.id} className="flex items-center gap-2">
                                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                                        {f.status === 'uploading' && f.progress === 100 && (
                                            <output className="text-text-2">
                                                Finalising upload…
                                            </output>
                                        )}
                                        {f.status === 'uploading' && f.progress < 100 && (
                                            <div
                                                role="progressbar"
                                                aria-label={f.name}
                                                aria-valuemin={0}
                                                aria-valuemax={100}
                                                aria-valuenow={f.progress}
                                                className="h-1.5 w-16 overflow-hidden rounded-full bg-field"
                                            >
                                                <div
                                                    className="h-full rounded-full bg-accent transition-all"
                                                    style={{ width: `${f.progress}%` }}
                                                />
                                            </div>
                                        )}
                                        {f.status === 'uploading' && (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => cancelUpload(f.id)}
                                                aria-label={`Cancel upload of ${f.name}`}
                                            >
                                                Cancel
                                            </Button>
                                        )}
                                        {f.status === 'complete' && (
                                            <span className="text-ok">{f.receipt}</span>
                                        )}
                                        {f.status === 'cancelled' && (
                                            <span className="text-text-2">Cancelled</span>
                                        )}
                                        {f.status === 'error' && (
                                            <span className="text-err">Failed</span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                </DialogBody>
            </DialogContent>
        </Dialog>
    );
}
