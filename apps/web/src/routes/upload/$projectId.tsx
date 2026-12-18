'use client';

import {
    CheckCircleIcon,
    CheckIcon,
    CircleNotchIcon,
    ClockIcon,
    ImageIcon,
    WarningCircleIcon
} from '@phosphor-icons/react';
import { LoadingNotice } from '@repo/ui/components/feedback';
import { cn } from '@repo/ui/lib/utils';
import { createFileRoute } from '@tanstack/react-router';
import Uppy from '@uppy/core';
import Tus from '@uppy/tus';
import { useCallback, useEffect, useRef, useState } from 'react';

import { transferLabel } from '~/lib/mediaUtils';
import { enableUploadRecovery, scrubInsecureTusResumeEntries } from '~/lib/tusClient';
import { $validateUploadToken } from '~/server/projects.fns';

export const Route = createFileRoute('/upload/$projectId')({
    validateSearch: (search: Record<string, unknown>) => ({
        token: typeof search.token === 'string' ? search.token : undefined
    }),
    head: () => ({
        meta: [{ title: 'Upload · Vizzy Studio' }]
    }),
    component: MobileUpload
});

interface FileProgress {
    name: string;
    progress: number;
    receipt?: string;
    status: 'uploading' | 'complete' | 'error';
}

function MobileUpload() {
    const { projectId } = Route.useParams();
    const { token } = Route.useSearch();

    const [validation, setValidation] = useState<{
        token: string;
        projectId: string;
        userEmail: string | null;
    } | null>(null);
    const currentValidation =
        validation?.token === token && validation?.projectId === projectId ? validation : null;
    const validating = Boolean(token && !currentValidation);
    const userEmail = currentValidation?.userEmail ?? '';
    const valid = Boolean(userEmail);
    const [files, setFiles] = useState<FileProgress[]>([]);
    const [totalComplete, setTotalComplete] = useState(0);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const uppyRef = useRef<Uppy | null>(null);

    // Keep each asynchronous result tied to the link that requested it.
    useEffect(() => {
        if (!token) return;
        let ignore = false;
        $validateUploadToken({ data: { token } })
            .then((result) => (result && result.projectId === projectId ? result.userEmail : null))
            .catch(() => null)
            .then((result) => {
                if (!ignore) setValidation({ token, projectId, userEmail: result });
            });
        return () => {
            ignore = true;
        };
    }, [token, projectId]);

    const uploadFiles = useCallback(
        (selectedFiles: File[]) => {
            if (selectedFiles.length === 0 || !token) return;
            scrubInsecureTusResumeEntries();

            const shouldAttachHandlers = !uppyRef.current;
            const uppy =
                uppyRef.current ??
                new Uppy({
                    restrictions: { allowedFileTypes: ['image/*', '.svg', 'video/*'] }
                }).use(Tus, {
                    endpoint: '/api/uploads/',
                    chunkSize: 5 * 1024 * 1024,
                    // Avoid reusing stale absolute upload URLs from previous sessions
                    // (e.g. cached http:// links after moving behind HTTPS).
                    storeFingerprintForResuming: false,
                    removeFingerprintOnSuccess: true
                });
            if (shouldAttachHandlers) enableUploadRecovery(uppy);
            uppyRef.current = uppy;

            const newEntries: FileProgress[] = [];

            for (const file of selectedFiles) {
                try {
                    uppy.addFile({
                        name: file.name,
                        type: file.type,
                        data: file,
                        meta: {
                            projectId,
                            userEmail,
                            uploadToken: token
                        }
                    });
                    newEntries.push({ name: file.name, progress: 0, status: 'uploading' });
                } catch {
                    // duplicate or invalid file
                }
            }

            setFiles((prev) => [...prev, ...newEntries]);

            if (shouldAttachHandlers) {
                uppy.on('upload-progress', (file, progress) => {
                    if (!file || !progress.bytesTotal) return;
                    const pct = Math.round((progress.bytesUploaded / progress.bytesTotal) * 100);
                    setFiles((prev) =>
                        prev.map((f) => (f.name === file.name ? { ...f, progress: pct } : f))
                    );
                });

                uppy.on('upload-success', (file, response) => {
                    if (!file) return;
                    setFiles((prev) =>
                        prev.map((f) =>
                            f.name === file.name
                                ? {
                                      ...f,
                                      progress: 100,
                                      status: 'complete',
                                      receipt: transferLabel(response.body)
                                  }
                                : f
                        )
                    );
                    setTotalComplete((c) => c + 1);
                });

                uppy.on('upload-error', (file) => {
                    if (!file) return;
                    setFiles((prev) =>
                        prev.map((f) => (f.name === file.name ? { ...f, status: 'error' } : f))
                    );
                });
            }

            uppy.upload();
        },
        [projectId, userEmail, token]
    );

    useEffect(
        () => () => {
            uppyRef.current?.destroy();
            uppyRef.current = null;
        },
        [projectId, token]
    );

    const handleFileInput = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            if (e.target.files?.length) {
                uploadFiles(Array.from(e.target.files));
                e.target.value = '';
            }
        },
        [uploadFiles]
    );

    if (validating) {
        return (
            <PhoneFrame>
                <LoadingNotice className="grow justify-center">Checking the link</LoadingNotice>
            </PhoneFrame>
        );
    }

    if (!valid) {
        return (
            <PhoneFrame>
                <div
                    role="alert"
                    className="flex grow flex-col items-center justify-center gap-3 text-center"
                >
                    <ClockIcon className="size-10 text-text-3" />
                    <h2 className="text-lg font-semibold">This link has expired</h2>
                    <p className="max-w-xs text-text-2">
                        Links last 15 minutes. On your computer, open Media, choose Upload and scan
                        the new code.
                    </p>
                </div>
            </PhoneFrame>
        );
    }

    const busy = files.some((f) => f.status === 'uploading');
    return (
        <PhoneFrame>
            <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.svg,video/*"
                className="hidden"
                onChange={handleFileInput}
            />
            <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                    'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-box border-2 border-dashed border-line-2 p-8 transition-colors active:border-accent active:bg-accent-bg',
                    files.length ? 'min-h-32' : 'grow'
                )}
            >
                <ImageIcon className="size-10 text-text-2" />
                <span className="font-semibold">
                    {files.length ? 'Upload more' : 'Choose photos and videos'}
                </span>
                <span className="text-text-2">From your library or camera</span>
            </button>

            {files.length > 0 && (
                <section aria-label="Uploads" className="flex flex-col gap-2">
                    <p role="status" className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold">
                            {totalComplete} of {files.length} uploaded
                        </span>
                        {busy && <span className="text-text-2">Keep this page open</span>}
                    </p>
                    <ul className="flex flex-col gap-2">
                        {files.map((f, i) => (
                            <li
                                key={`${f.name}-${i}`}
                                className="flex items-center gap-3 rounded-box border border-line bg-panel p-3"
                            >
                                {f.status === 'complete' && (
                                    <CheckCircleIcon
                                        weight="fill"
                                        className="size-5 shrink-0 text-ok"
                                        aria-label="Uploaded"
                                    />
                                )}
                                {f.status === 'error' && (
                                    <WarningCircleIcon
                                        weight="fill"
                                        className="size-5 shrink-0 text-err"
                                        aria-label="Failed"
                                    />
                                )}
                                {f.status === 'uploading' && (
                                    <CircleNotchIcon
                                        className="size-5 shrink-0 animate-spin text-text-2"
                                        aria-hidden
                                    />
                                )}
                                <div className="flex min-w-0 flex-1 flex-col gap-1">
                                    <span className="flex items-baseline justify-between gap-2">
                                        <span className="truncate font-mono">{f.name}</span>
                                        {f.status === 'uploading' && (
                                            <output className="shrink-0 text-text-2 tabular-nums">
                                                {f.progress === 100
                                                    ? 'Finalising upload…'
                                                    : `${f.progress} %`}
                                            </output>
                                        )}
                                    </span>
                                    {f.status === 'complete' && (
                                        <span className="text-text-2">{f.receipt}</span>
                                    )}
                                    {f.status === 'error' && (
                                        <span className="text-err">Not uploaded. Try again.</span>
                                    )}
                                    {f.status === 'uploading' && (
                                        <div
                                            role="progressbar"
                                            aria-label={f.name}
                                            aria-valuemin={0}
                                            aria-valuemax={100}
                                            aria-valuenow={f.progress}
                                            className="h-1.5 overflow-hidden rounded-full bg-field"
                                        >
                                            <div
                                                className="h-full rounded-full bg-accent transition-all"
                                                style={{ width: `${f.progress}%` }}
                                            />
                                        </div>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>
                    {!busy && totalComplete > 0 && (
                        <p className="flex items-center gap-2 rounded-box bg-ok/10 p-3">
                            <CheckIcon className="size-5 shrink-0 text-ok" />
                            They are in Media on your computer. Processing starts now.
                        </p>
                    )}
                </section>
            )}
            <p className="text-text-2">Files go straight to this project.</p>
        </PhoneFrame>
    );
}

/** The phone page (S18), under the global bar: what it does, then its content. */
function PhoneFrame({ children }: { children: React.ReactNode }) {
    return (
        <main className="flex min-h-full grow flex-col gap-4 p-4">
            <h1 className="text-lg font-semibold">Upload to this project</h1>
            {children}
        </main>
    );
}
