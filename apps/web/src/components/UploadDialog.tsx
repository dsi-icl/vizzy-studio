import {
    CloudArrowUpIcon,
    DeviceMobileIcon,
    CircleNotchIcon,
    UploadSimpleIcon,
    XIcon
} from '@phosphor-icons/react';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogTitle,
    DialogTrigger
} from '@repo/ui/components/dialog';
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
                    margin: 0,
                    errorCorrectionLevel: 'L',
                    color: {
                        dark: '#939393FF',
                        light: '#00000000'
                    }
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
            <DialogContent className="w-160 max-w-[90vw]">
                <div className="flex items-center justify-between border-b border-border px-6 py-4">
                    <DialogTitle className="flex items-center gap-2">
                        <CloudArrowUpIcon size={20} weight="bold" />
                        Upload Assets
                    </DialogTitle>
                    <DialogClose className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground">
                        <XIcon size={16} weight="bold" />
                    </DialogClose>
                </div>

                <div className="flex min-h-75 divide-x divide-border">
                    {/* Left: QR Code */}
                    <div className="flex w-1/2 flex-col items-center justify-center gap-3 p-6">
                        <DeviceMobileIcon
                            size={24}
                            weight="bold"
                            className="text-muted-foreground"
                        />
                        <p className="text-center text-xs text-muted-foreground">
                            Scan to upload from your phone
                        </p>
                        {qrDataUrl ? (
                            <img
                                src={qrDataUrl}
                                alt="Upload QR Code"
                                loading="eager"
                                fetchPriority="high"
                                decoding="async"
                                className="rounded-lg border border-border"
                                width={160}
                                height={160}
                            />
                        ) : (
                            <div className="flex h-40 w-40 items-center justify-center rounded-lg border border-border">
                                <CircleNotchIcon
                                    size={24}
                                    className="animate-spin text-muted-foreground"
                                />
                            </div>
                        )}
                        {token && (
                            <div className="flex flex-col items-center gap-1">
                                <code className="rounded bg-muted px-2 py-1 font-mono text-xs tracking-widest">
                                    {token}
                                </code>
                                <span className="text-[10px] text-muted-foreground">
                                    Expires in {timeLeft}
                                </span>
                            </div>
                        )}
                        {!token && tokenExpiresAt > 0 && (
                            <p className="text-xs text-destructive">
                                This link has expired. Uploads already started will continue. Reopen
                                the dialog to start another upload.
                            </p>
                        )}
                    </div>

                    {/* Right: Drag & Drop */}
                    <div className="flex w-1/2 flex-col p-6">
                        {!createTokenFn && (
                            <label className="mb-3 flex items-center gap-2 text-sm">
                                <input
                                    type="checkbox"
                                    checked={keepOriginal}
                                    onChange={(e) => setKeepOriginal(e.target.checked)}
                                />
                                Keep video originals for future encoding (uses extra storage)
                            </label>
                        )}
                        {folders && (
                            <div className="mb-3">
                                <UploadFolderField
                                    manager={folders}
                                    value={folder}
                                    onChange={setFolder}
                                />
                            </div>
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
                            onClick={() => chooseFiles(false)}
                            onDragOver={(e) => {
                                e.preventDefault();
                                setDragOver(true);
                            }}
                            onDragLeave={() => setDragOver(false)}
                            onDrop={handleDrop}
                            className={`flex flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed transition-colors ${
                                dragOver
                                    ? 'border-primary bg-primary/10'
                                    : 'border-border hover:border-primary/50'
                            }`}
                        >
                            <UploadSimpleIcon size={32} className="text-muted-foreground" />
                            <span className="text-xs text-muted-foreground">
                                Drop files or click to browse
                            </span>
                            <span className="text-[10px] text-muted-foreground/60">
                                Images, videos, and WOFF2 fonts
                            </span>
                        </button>

                        {projectId !== PUBLIC_ASSET_PROJECT_ID && (
                            <button
                                type="button"
                                className="mt-3 cursor-pointer rounded-md border p-3 text-center text-sm hover:bg-muted"
                                onClick={() => chooseFiles(true)}
                            >
                                Upload data files
                                <span className="block text-xs text-muted-foreground">
                                    Any format · up to 2 GiB each · for code
                                </span>
                            </button>
                        )}
                        {files.some((f) => f.status === 'uploading') && (
                            <p className="mt-2 text-xs text-muted-foreground">
                                You can close this dialog. Keep this tab open until uploads finish.
                            </p>
                        )}
                        {files.length > 0 && (
                            <div className="mt-3 max-h-32 space-y-1.5 overflow-y-auto">
                                {files.map((f) => (
                                    <div key={f.id} className="flex items-center gap-2">
                                        <div className="flex-1 truncate text-xs">{f.name}</div>
                                        {f.status === 'uploading' && f.progress === 100 && (
                                            <output className="text-xs">Finalising upload…</output>
                                        )}
                                        {f.status === 'uploading' && f.progress < 100 && (
                                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                                                <div
                                                    className="h-full rounded-full bg-primary transition-all"
                                                    style={{ width: `${f.progress}%` }}
                                                />
                                            </div>
                                        )}
                                        {f.status === 'uploading' && (
                                            <button
                                                type="button"
                                                onClick={() => cancelUpload(f.id)}
                                                aria-label={`Cancel upload of ${f.name}`}
                                                className="cursor-pointer text-[10px] text-muted-foreground hover:text-destructive"
                                            >
                                                Cancel
                                            </button>
                                        )}
                                        {f.status === 'complete' && (
                                            <span className="text-[10px] text-green-500">
                                                {f.receipt}
                                            </span>
                                        )}
                                        {f.status === 'cancelled' && (
                                            <span className="text-[10px] text-muted-foreground">
                                                Canceled
                                            </span>
                                        )}
                                        {f.status === 'error' && (
                                            <span className="text-[10px] text-destructive">
                                                Failed
                                            </span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
