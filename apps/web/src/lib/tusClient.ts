import { browserState } from '@repo/ui/lib/browser-storage';
export function scrubInsecureTusResumeEntries() {
    if (typeof window === 'undefined') return;
    if (window.location.protocol !== 'https:') return;

    try {
        const keysToDelete: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
            const key = window.localStorage.key(i);
            if (!key || !key.startsWith('tus::')) continue;
            const value = window.localStorage.getItem(key);
            if (value && value.includes('http://')) {
                keysToDelete.push(key);
            }
        }
        for (const key of keysToDelete) {
            window.localStorage.removeItem(key);
        }
    } catch {
        // no-op: localStorage may be unavailable in strict privacy contexts
    }
}

async function digest(bytes: ArrayBuffer) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

// Hash the entire file without retaining a video-sized ArrayBuffer.
export async function resumeKey(file: Blob, scope: string) {
    const block = 5 * 1024 * 1024;
    const hashes = new Uint8Array((1 + Math.ceil(file.size / block)) * 32);
    hashes.set(await digest(new TextEncoder().encode(scope).buffer));
    for (let at = 0; at < file.size; at += block) {
        hashes.set(
            await digest(await file.slice(at, at + block).arrayBuffer()),
            (1 + at / block) * 32
        );
    }
    return Array.from(await digest(hashes.buffer), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function enableUploadRecovery(uppy: import('@uppy/core').default) {
    uppy.addPreProcessor(async (ids) => {
        if (!globalThis.crypto?.subtle) return;
        let device;
        try {
            device = browserState.getItem('vizzy-upload-device') || crypto.randomUUID();
            browserState.setItem('vizzy-upload-device', device);
        } catch {
            return;
        }
        for (const id of ids) {
            const file = uppy.getFile(id);
            if (!file || !(file.data instanceof Blob) || !file.meta.uploadToken) continue;
            const key = await resumeKey(
                file.data,
                JSON.stringify([
                    device,
                    file.name,
                    file.meta.kind ?? 'media',
                    file.meta.keepVideoOriginal ?? 'no'
                ])
            );
            if (!uppy.getFile(id)) continue;
            const response = await fetch('/api/uploads/resume', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: file.meta.uploadToken, key })
            });
            if (!response.ok)
                throw Error(
                    response.status === 401
                        ? 'Refresh the upload link and reselect the file.'
                        : 'Cannot resume this transfer yet. Retry shortly.'
                );
            const result = (await response.json()) as { id?: string };
            if (!uppy.getFile(id)) continue;
            uppy.setFileMeta(id, { resumeKey: key });
            if (result.id && /^[a-zA-Z0-9_-]+$/.test(result.id))
                uppy.setFileState(id, { tus: { uploadUrl: '/api/uploads/' + result.id } });
        }
    });
}
