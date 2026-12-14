import { useAuth } from '@repo/auth/tanstack/hooks';
import type { Project } from '@repo/ui/components/project-card';
import { ProjectCard } from '@repo/ui/components/project-card';
import { useCallback } from 'react';
import { toast } from 'sonner';

import { GalleryEngine } from '~/lib/galleryEngine';
import { useGalleryStore } from '~/lib/galleryStore';
import { createSignedServerFnFetch } from '~/lib/signedFetch';
import { $issueControllerPortalToken } from '~/server/portal.fns';

const BIND_ACK_TIMEOUT_MS = 5000;

interface GalleryProjectCardProps {
    project: Project & {
        id: string;
        publishedCommitId?: string | null;
    };
    autoOpenSignal?: string | number | null;
    forceDemoteFullscreenSignal?: string | number | null;
    forceCloseMinimizedSignal?: string | number | null;
    forceCloseSignal?: string | number | null;
    allowWallActions?: boolean;
    availableWalls?: Array<{
        id: string;
        name: string;
        connectedNodes: number;
        isBound?: boolean;
    }>;
}

export function GalleryProjectCard({
    project,
    autoOpenSignal,
    forceDemoteFullscreenSignal,
    forceCloseMinimizedSignal,
    forceCloseSignal,
    allowWallActions = true,
    availableWalls = []
}: GalleryProjectCardProps) {
    const { user } = useAuth();

    const wallId = useGalleryStore((s) => s.wallId);
    const isEnrolledDevice = useGalleryStore((s) => s.isEnrolledDevice);
    const canAdminBindWall = user?.role === 'admin';
    const canBindWall = allowWallActions && (canAdminBindWall || isEnrolledDevice);

    const handleLoadProject = useCallback(
        async (wallId: string) => {
            if (!project.publishedCommitId) {
                toast.error('This project has no published commit');
                return false;
            }

            try {
                const engine = GalleryEngine.getInstance();
                if (!(await engine.waitUntilReady(BIND_ACK_TIMEOUT_MS))) {
                    toast.error('Gallery is disconnected. Reconnect and try again.');
                    return false;
                }
                const bound = new Promise<boolean>((resolve) => {
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    const unsubscribe = engine.onWallBindingChanged((event) => {
                        if (event.wallId !== wallId) return;
                        if (!event.bound || event.projectId !== project.id) return;
                        if (timer) clearTimeout(timer);
                        unsubscribe();
                        resolve(true);
                    });
                    timer = setTimeout(() => {
                        unsubscribe();
                        resolve(false);
                    }, BIND_ACK_TIMEOUT_MS);
                });
                engine.sendJSON({
                    type: 'bind_wall',
                    wallId,
                    projectId: project.id,
                    commitId: project.publishedCommitId,
                    slideId: 'default'
                });
                if (!(await bound)) {
                    toast.error('Could not load project on wall');
                    return false;
                }
                toast.success('Project loaded on wall');
                return true;
            } catch (e: any) {
                toast.error(e?.message ?? 'Could not load project on wall');
                return false;
            }
        },
        [project.id, project.publishedCommitId]
    );

    const handleWallRebootRequest = useCallback(async (_wallId: string) => {
        try {
            const engine = GalleryEngine.getInstance();
            engine.sendJSON({ type: 'reboot' });
            return true;
        } catch (e: any) {
            toast.error(e?.message ?? 'Could not refresh wall screens');
            return false;
        }
    }, []);

    const handleWallUnbindRequest = useCallback(async (wallId: string) => {
        try {
            const engine = GalleryEngine.getInstance();
            engine.unbindWall(wallId);
            return true;
        } catch (e: any) {
            toast.error(e?.message ?? 'Could not unbind wall');
            return false;
        }
    }, []);

    const handleControllerTokenRequest = useCallback(
        async (wallId: string, launchId?: string) => {
            const isWallNotBoundError = (error: unknown) => {
                const message =
                    typeof error === 'object' && error !== null && 'message' in error
                        ? String((error as { message?: unknown }).message ?? '')
                        : '';
                return message.includes('Wall is not currently bound');
            };

            const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

            const maxAttempts = 8;
            for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
                try {
                    const result = await $issueControllerPortalToken({
                        data: {
                            wallId,
                            expected: project.publishedCommitId
                                ? {
                                      project: project.id,
                                      commit: project.publishedCommitId,
                                      launchId
                                  }
                                : undefined
                        },
                        fetch: createSignedServerFnFetch({
                            deviceKind: 'gallery',
                            wallId
                        })
                    });
                    return {
                        ...result,
                        watch: (refresh: (revision: number) => void) =>
                            GalleryEngine.getInstance().onWallBindingChanged((event) => {
                                if (
                                    event.wallId === wallId &&
                                    event.bound &&
                                    event.projectId === project.id &&
                                    event.commitId === project.publishedCommitId &&
                                    event.revision !== undefined
                                )
                                    refresh(event.revision);
                            })
                    };
                } catch (e: unknown) {
                    if (isWallNotBoundError(e) && attempt < maxAttempts) {
                        await sleep(200);
                        continue;
                    }
                    toast.error(
                        (typeof e === 'object' && e !== null && 'message' in e
                            ? String((e as { message?: unknown }).message ?? '')
                            : '') || 'Could not initialize controller API token'
                    );
                    return null;
                }
            }

            return null;
        },
        [project.id, project.publishedCommitId]
    );

    const hasCustomRenderUrl =
        typeof project.customRenderUrl === 'string' && project.customRenderUrl.trim().length > 0;
    const previewHref =
        user && project.publishedCommitId && !hasCustomRenderUrl
            ? `/quarry/view/${encodeURIComponent(project.id)}/${encodeURIComponent(project.publishedCommitId)}`
            : undefined;
    const previewDisabledReason =
        user && hasCustomRenderUrl
            ? 'Preview is unavailable because this project uses a custom render URL.'
            : undefined;

    return (
        <ProjectCard
            project={project}
            previewHref={previewHref}
            previewDisabledReason={previewDisabledReason}
            loadUnavailableMessage={
                !user && !isEnrolledDevice ? 'Sign in to load this project on a wall.' : undefined
            }
            autoOpenSignal={autoOpenSignal}
            forceDemoteFullscreenSignal={forceDemoteFullscreenSignal}
            forceCloseMinimizedSignal={forceCloseMinimizedSignal}
            forceCloseSignal={forceCloseSignal}
            availableWalls={availableWalls}
            onLoadProject={canBindWall ? handleLoadProject : undefined}
            onWallRebootRequest={canBindWall ? handleWallRebootRequest : undefined}
            onWallUnbindRequest={canBindWall ? handleWallUnbindRequest : undefined}
            onControllerTokenRequest={canBindWall ? handleControllerTokenRequest : undefined}
            presetWallId={wallId}
            hideWallPicker={!canAdminBindWall && isEnrolledDevice}
        />
    );
}
