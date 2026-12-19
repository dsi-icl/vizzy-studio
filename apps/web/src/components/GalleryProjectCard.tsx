import { useAuth } from '@repo/auth/tanstack/hooks';
import type { Project } from '@repo/ui/components/project-card';
import { ProjectCard } from '@repo/ui/components/project-card';
import type { WallGeometry } from '@repo/ui/components/wall-glyph';
import { useLocation } from '@tanstack/react-router';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { toast } from 'sonner';

import { BindWallRefused, bindFailureMessage, bindGalleryWallAndWait } from '~/lib/galleryBindAck';
import { GalleryEngine } from '~/lib/galleryEngine';
import { useGalleryStore } from '~/lib/galleryStore';
import { signInPath } from '~/lib/returnTo';
import { createSignedServerFnFetch } from '~/lib/signedFetch';
import { grantLoss, heldElsewhere as wallHeldElsewhere, type WallLoss } from '~/lib/wallLoss';
import { $issueControllerPortalToken } from '~/server/portal.fns';

const BIND_ACK_TIMEOUT_MS = 5000;
/** Undo after Hold to end (decision 9). */
const UNDO_END_MS = 6000;

interface GalleryProjectCardProps {
    project: Project & {
        id: string;
        publishedCommitId?: string | null;
    };
    bindings: Array<{
        wallId: string;
        boundProjectId?: string | null;
        boundSource?: string | null;
        boundCommitId?: string | null;
        boundSlideId?: string | null;
    }>;
    wallName: string | null;
    layout: WallGeometry | null;
    presenting: boolean;
    autoOpenSignal?: string | number | null;
    forceDemoteFullscreenSignal?: string | number | null;
    /** The room's grant was refused: another session now holds the wall. */
    onWallLost?: (projectId: string, loss: WallLoss) => void;
    forceCloseMinimizedSignal?: string | number | null;
    forceCloseSignal?: string | number | null;
}

/** Shows a project on this Gallery's own wall (decisions 8 and 21) and drives it. */
export function GalleryProjectCard({
    project,
    bindings,
    wallName,
    layout,
    presenting,
    autoOpenSignal,
    forceDemoteFullscreenSignal,
    onWallLost,
    forceCloseMinimizedSignal,
    forceCloseSignal
}: GalleryProjectCardProps) {
    const { user } = useAuth();

    const wallId = useGalleryStore((s) => s.wallId);
    const isEnrolledDevice = useGalleryStore((s) => s.isEnrolledDevice);
    const canBindWall = Boolean(wallId) && (user?.role === 'admin' || isEnrolledDevice);
    const here = useLocation({ select: (location) => location.href });

    // Publishing changes the next launch only. Keep the grant effect stable across catalogue refreshes.
    const current = useRef({ bindings, published: project.publishedCommitId });
    useLayoutEffect(() => {
        current.current = { bindings, published: project.publishedCommitId };
    }, [bindings, project.publishedCommitId]);

    const show = useCallback(
        async (commitId: string | null | undefined, slideId?: string) => {
            if (!wallId) throw new Error('This Gallery has no wall.');
            if (!commitId) throw new Error('This project has no published version.');
            const engine = GalleryEngine.getInstance();
            if (!(await engine.waitUntilReady(BIND_ACK_TIMEOUT_MS))) {
                throw new Error('Gallery is disconnected. Reconnect and try again.');
            }
            try {
                await bindGalleryWallAndWait(
                    engine,
                    { wallId, projectId: project.id, commitId, slideId },
                    BIND_ACK_TIMEOUT_MS
                );
            } catch (error) {
                // GAL-20: say why nothing changed, from the server's reason where it gave one.
                throw new Error(
                    bindFailureMessage(
                        error instanceof BindWallRefused ? error.reason : null,
                        layout
                    )
                );
            }
        },
        [wallId, project.id, layout]
    );

    const handleShowOnWall = useCallback(
        () => show(project.publishedCommitId),
        [show, project.publishedCommitId]
    );

    // Hold to end: the wall goes dark at once (decision 28). Undo brings the presentation back at
    // the same slide with a short reload (decision 39); after that, Show again starts afresh.
    const handleEnd = useCallback(() => {
        if (!wallId) return;
        // Another session holds the wall (Studio, say): closing this card must not end it.
        const heldElsewhere = () =>
            wallHeldElsewhere(
                current.current.bindings.find((w) => w.wallId === wallId),
                project.id
            );
        if (heldElsewhere()) return;
        const bound = current.current.bindings.find(
            (w) =>
                w.wallId === wallId &&
                w.boundSource === 'gallery' &&
                w.boundProjectId === project.id
        );
        const commitId = bound?.boundCommitId ?? current.current.published;
        const slideId = bound?.boundSlideId ?? undefined;
        try {
            GalleryEngine.getInstance().unbindWall(wallId);
        } catch (e: unknown) {
            toast.error(e instanceof Error ? e.message : 'Could not end the presentation');
            return;
        }
        const restore = (commit: string | null | undefined, slide?: string) => {
            // Never put this project back over a session that has since taken the wall.
            if (heldElsewhere()) {
                toast.message('The wall is in use by another session');
                return;
            }
            void show(commit, slide).catch((e: unknown) =>
                toast.error('Couldn’t show it on the wall', {
                    description: e instanceof Error ? e.message : undefined
                })
            );
        };
        let undone = false;
        // Focus moves to Undo, so the person who ended it can take it back at once (GAL-38).
        requestAnimationFrame(() => {
            const undo = [
                ...document.querySelectorAll<HTMLButtonElement>(
                    '[data-sonner-toast] button[data-action]'
                )
            ].filter((button) => button.textContent === 'Undo');
            undo[undo.length - 1]?.focus();
        });
        toast('Presentation ended', {
            duration: UNDO_END_MS,
            action: {
                label: 'Undo',
                onClick: () => {
                    undone = true;
                    restore(commitId, slideId);
                }
            },
            onAutoClose: () => {
                if (undone) return;
                toast('Presentation ended', {
                    action: {
                        label: 'Show again',
                        onClick: () => restore(current.current.published)
                    }
                });
            }
        });
    }, [wallId, project.id, show]);

    const handleControllerTokenRequest = useCallback(
        async (launchId?: string) => {
            if (!wallId) return null;
            const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

            const maxAttempts = 8;
            for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
                try {
                    const bound = current.current.bindings.find(
                        (w) =>
                            w.wallId === wallId &&
                            w.boundSource === 'gallery' &&
                            w.boundProjectId === project.id
                    );
                    const commit = bound?.boundCommitId ?? current.current.published;
                    if (!commit) return null;
                    const result = await $issueControllerPortalToken({
                        data: {
                            wallId,
                            expected: { project: project.id, commit, launchId }
                        },
                        fetch: createSignedServerFnFetch({
                            deviceKind: 'gallery',
                            wallId
                        })
                    });
                    if ('refused' in result) {
                        if (result.refused === 'unbound' && attempt < maxAttempts) {
                            await sleep(200);
                            continue;
                        }
                        const wall = current.current.bindings.find((w) => w.wallId === wallId);
                        const loss = grantLoss(
                            result.refused,
                            wall?.boundSource === 'gallery' && wall.boundProjectId === project.id
                        );
                        // A refused grant is never asked again: the wall is no longer this card's.
                        if (!loss) return null;
                        onWallLost?.(project.id, loss);
                        return { refused: true as const };
                    }
                    return {
                        ...result,
                        watch: (refresh: (revision: number) => void) =>
                            GalleryEngine.getInstance().onWallBindingChanged((event) => {
                                if (
                                    event.wallId === wallId &&
                                    event.bound &&
                                    event.projectId === project.id &&
                                    event.commitId === commit &&
                                    event.revision !== undefined
                                )
                                    refresh(event.revision);
                            })
                    };
                } catch {
                    // GAL-P55: the card says the controller couldn't connect; the side bar still works.
                    return null;
                }
            }

            return null;
        },
        [wallId, project.id, onWallLost]
    );

    return (
        <ProjectCard
            project={project}
            wallId={wallId}
            wallName={wallName}
            format={layout}
            presenting={presenting}
            showUnavailableMessage={
                canBindWall
                    ? undefined
                    : !wallId
                      ? 'This Gallery is not on a wall. Open the Gallery on a wall, or use Show on wall in Studio.'
                      : !user
                        ? 'Sign in to show this on a wall.'
                        : 'Only administrators and this wall’s Gallery screen can show projects here.'
            }
            signInHref={!canBindWall && wallId && !user ? signInPath(here) : undefined}
            autoOpenSignal={autoOpenSignal}
            forceDemoteFullscreenSignal={forceDemoteFullscreenSignal}
            forceCloseMinimizedSignal={forceCloseMinimizedSignal}
            forceCloseSignal={forceCloseSignal}
            onShowOnWall={canBindWall ? handleShowOnWall : undefined}
            onEnd={canBindWall ? handleEnd : undefined}
            onControllerTokenRequest={canBindWall ? handleControllerTokenRequest : undefined}
        />
    );
}
