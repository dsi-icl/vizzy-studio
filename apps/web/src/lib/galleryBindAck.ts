import type { BindWallFailure } from './types';

interface WallBindingChanged {
    wallId: string;
    bound: boolean;
    projectId?: string;
    commitId?: string;
}

interface BindWallResult {
    requestId: string;
    wallId: string;
    ok: boolean;
    reason?: BindWallFailure;
}

interface BindWallMessage {
    type: 'bind_wall';
    requestId: string;
    wallId: string;
    projectId: string;
    commitId: string;
    /** A slide id, or `default` for the presentation's first slide. */
    slideId: string;
}

interface GalleryBindingClient {
    sendJSON(message: BindWallMessage): boolean | void;
    onWallBindingChanged(callback: (change: WallBindingChanged) => void): () => void;
    onBindWallResult(callback: (result: BindWallResult) => void): () => void;
}

/** The wall's layout, to say which presentation it needs. */
interface WallShape {
    columns: number;
    rows: number;
}

/**
 * What the Gallery says when a bind changed nothing (GAL-20): "Nothing changed, because …".
 * `null` is a bind the server never answered.
 */
export function bindFailureMessage(reason: BindWallFailure | null, wall?: WallShape | null) {
    const because = {
        not_allowed: 'this Gallery cannot show on that wall',
        signage_owned: 'signage runs on this wall',
        unknown_wall: 'this wall is not set up',
        invalid_slide: 'this release changed. Try again',
        invalid_commit: 'this release changed. Try again',
        invalid_stage: 'this release changed. Try again',
        stale_binding: 'this release changed. Try again',
        layout_mismatch: wall
            ? `this wall needs a ${wall.columns} × ${wall.rows} presentation`
            : 'this presentation does not fit this wall',
        bind_failed: 'the wall did not respond'
    } satisfies Record<BindWallFailure, string>;
    return `Nothing changed, because ${reason ? because[reason] : because.bind_failed}.`;
}

/** A bind that changed nothing: the server's reason, or `null` when it never answered. */
export class BindWallRefused extends Error {
    constructor(readonly reason: BindWallFailure | null) {
        super(reason ?? 'no_answer');
    }
}

function newRequestId() {
    return `bind_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Confirm the requested binding before reporting success or issuing a controller grant. A refusal
 * rejects at once with the server's reason; silence rejects at the timeout with no reason.
 */
export function bindGalleryWallAndWait(
    client: GalleryBindingClient,
    input: { wallId: string; projectId: string; commitId: string; slideId?: string },
    timeoutMs = 15_000
): Promise<void> {
    const requestId = newRequestId();
    return new Promise((resolve, reject) => {
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        const stop = () => {
            clearTimeout(timeoutId);
            unsubscribe();
            unsubscribeResult();
        };
        const unsubscribe = client.onWallBindingChanged((change) => {
            if (
                change.wallId !== input.wallId ||
                !change.bound ||
                change.projectId !== input.projectId ||
                change.commitId !== input.commitId
            ) {
                return;
            }
            stop();
            resolve();
        });
        const unsubscribeResult = client.onBindWallResult((result) => {
            if (result.requestId !== requestId || result.ok) return;
            stop();
            reject(new BindWallRefused(result.reason ?? null));
        });
        timeoutId = setTimeout(() => {
            stop();
            reject(new BindWallRefused(null));
        }, timeoutMs);
        try {
            const { slideId = 'default', ...target } = input;
            if (client.sendJSON({ type: 'bind_wall', requestId, ...target, slideId }) === false) {
                throw new Error('Gallery connection is not ready');
            }
        } catch (error) {
            stop();
            reject(error);
        }
    });
}
