import { ImagesIcon } from '@phosphor-icons/react';
import { useAuth } from '@repo/auth/tanstack/hooks';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { stageLayoutsEqual } from '@repo/db/schema';
import { Button } from '@repo/ui/components/button';
import { EmptyState } from '@repo/ui/components/feedback';
import { Logo } from '@repo/ui/components/logo';
import type { Project } from '@repo/ui/components/project-card';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useLocation } from '@tanstack/react-router';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { AboutScreenDialog } from '~/components/gallery/AboutScreenDialog';
import { GalleryFooterLine } from '~/components/gallery/GalleryFooterLine';
import {
    GalleryLegalDialog,
    type GalleryLegalNotice
} from '~/components/gallery/GalleryLegalDialog';
import { GalleryRoomHeader } from '~/components/gallery/GalleryRoomHeader';
import { TakeoverRequest } from '~/components/gallery/TakeoverRequest';
import { useDarkRoom } from '~/components/gallery/useDarkRoom';
import { GalleryProjectCard } from '~/components/GalleryProjectCard';
import { LiveGalleryController } from '~/components/LiveGalleryController';
import { QrCode } from '~/components/QrCode';
import { getOrCreateDeviceIdentity } from '~/lib/deviceIdentity';
import { GalleryEngine } from '~/lib/galleryEngine';
import { initGalleryStore, useGalleryStore } from '~/lib/galleryStore';
import { takeoverDeadline } from '~/lib/takeoverClock';
import { WALL_LOSS_NOTICE, type WallLoss } from '~/lib/wallLoss';
import { galleryWallQueryOptions, type GalleryWall } from '~/server/galleryWall.fns';
import { publishedProjectsQueryOptions } from '~/server/projects.queries';
import { wallsQueryOptions } from '~/server/walls.queries';

export const Route = createFileRoute('/gallery/')({
    loader: async ({ context, location }) => {
        const viewer = await context.queryClient.ensureQueryData(authQueryOptions());
        // The initial filter count and cards must come from the same snapshot
        // as the dehydrated query cache, including on a direct page load.
        const params = new URLSearchParams(location.searchStr);
        // The wall's name and format come with the feed, so the first paint is already this
        // wall's Gallery (decision 12).
        await Promise.all([
            context.queryClient.ensureQueryData(
                publishedProjectsQueryOptions(viewer?.email ?? null)
            ),
            context.queryClient.ensureQueryData(galleryWallQueryOptions(params.get('w') || null))
        ]);
        if (typeof window !== 'undefined') {
            initGalleryStore({
                wallId: params.get('w') || null,
                enrollmentModeEnabled: params.has('enroll')
            });
        }
    },
    component: HomePage,
    head: () => ({
        meta: [{ title: 'Gallery · Vizzy Studio' }]
    })
});

type TagBucketKey = 'A-F' | 'G-L' | 'M-R' | 'S-Z' | '#';
const TAG_BUCKETS: { key: TagBucketKey; matches: (tag: string) => boolean }[] = [
    { key: 'A-F', matches: (t) => /^[a-f]/i.test(t) },
    { key: 'G-L', matches: (t) => /^[g-l]/i.test(t) },
    { key: 'M-R', matches: (t) => /^[m-r]/i.test(t) },
    { key: 'S-Z', matches: (t) => /^[s-z]/i.test(t) },
    { key: '#', matches: (t) => !/^[a-z]/i.test(t) }
];

type ProjectWithId = Project & { id: string; publishedCommitId?: string | null };

type WallListEntry = {
    wallId: string;
    name: string;
    connectedNodes: number;
    boundProjectId?: string | null;
    boundCommitId?: string | null;
    boundSlideId?: string | null;
    boundSource?: 'live' | 'gallery' | 'signage' | null;
};

function HomePage() {
    const { user } = useAuth();
    const [activeTag, setActiveTag] = useState<string | null>(null);
    const [activeBucket, setActiveBucket] = useState<TagBucketKey | null>(null);
    const [enrollmentPayload, setEnrollmentPayload] = useState<string | null>(null);
    const [autoOpenRevision, setAutoOpenRevision] = useState(0);
    const [liveSessionRevision, setLiveSessionRevision] = useState(0);
    const [syncedCloseRevision, setSyncedCloseRevision] = useState(0);
    const [syncedCloseProjectId, setSyncedCloseProjectId] = useState<string | null>(null);
    const viewerEmail = user?.email ?? null;
    const { data: publishedProjects = [] } = useQuery(publishedProjectsQueryOptions(viewerEmail));
    const queryClient = useQueryClient();
    const searchStr = useLocation({ select: (location) => location.searchStr });
    const requestedWallId = useMemo(
        () => new URLSearchParams(searchStr).get('w') || null,
        [searchStr]
    );
    const [pendingOverride, setPendingOverride] = useState<{
        requestId: string;
        wallId: string;
        projectId: string;
        commitId: string;
        slideId: string;
        source: 'live' | 'gallery';
        requesterName?: string;
        /** This device's deadline for the server's window (decision 93, GAL-45). */
        clock: { deadline: number; window: number };
    } | null>(null);
    const pendingOverrideIdRef = useRef<string | null>(null);
    const [aboutOpen, setAboutOpen] = useState(false);
    const [legalNotice, setLegalNotice] = useState<GalleryLegalNotice | null>(null);
    const openNotice = (notice: GalleryLegalNotice) => {
        setAboutOpen(false);
        setLegalNotice(notice);
    };
    const filtersAsideRef = useRef<HTMLElement | null>(null);
    const liveBoundForTargetRef = useRef(false);
    const lastGalleryBoundProjectRef = useRef<string | null>(null);
    const loseWallRef = useRef<((loss: WallLoss, projectId?: string) => void) | null>(null);
    const handleWallLost = useCallback(
        (projectId: string, loss: WallLoss) => loseWallRef.current?.(loss, projectId),
        []
    );

    const storeWallId = useGalleryStore((s) => s.wallId);
    // The store follows the URL after hydration; the server render already knows the wall.
    const wallId = storeWallId ?? requestedWallId;
    const { data: galleryWall } = useQuery(galleryWallQueryOptions(wallId));
    const assignedWallLayout = galleryWall?.layout ?? null;
    const deviceEnrollmentId = useGalleryStore((s) => s.deviceEnrollmentId);
    const enrollmentModeEnabled = useGalleryStore((s) => s.enrollmentModeEnabled);

    useEffect(() => {
        const params = new URLSearchParams(searchStr);
        initGalleryStore({
            wallId: params.get('w') || null,
            enrollmentModeEnabled: params.has('enroll')
        });
    }, [searchStr]);

    const galleryEnrollmentGateActive = enrollmentModeEnabled && Boolean(deviceEnrollmentId);
    // The Gallery device (`?l=gallery`) has its own room chrome and sits in a dark room (decision 51).
    const device = useMemo(
        () => new URLSearchParams(searchStr).get('l') === 'gallery',
        [searchStr]
    );
    useDarkRoom(device);

    // Administrators also read the full wall list; everyone else gets wall state from the engine.
    const { data: walls = [] } = useQuery({
        ...wallsQueryOptions(),
        enabled: user?.role === 'admin'
    });
    const wallName = wallId ? (galleryWall?.name ?? wallId) : null;

    const galleryEngine = useMemo(
        () => (typeof window !== 'undefined' ? GalleryEngine.getInstance() : null),
        // The singleton follows the stored wall, which it reads itself; the request's wall
        // stands in for it only until hydration, so it must not key the engine.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [storeWallId]
    );

    useEffect(() => {
        liveBoundForTargetRef.current = false;
    }, [wallId]);

    useEffect(() => {
        if (!galleryEngine) return;
        const wallsQueryKey = wallsQueryOptions().queryKey;
        const publishedProjectsQueryKey = publishedProjectsQueryOptions(viewerEmail).queryKey;
        const triggerSyncedCardClose = (projectId: string | null) => {
            if (!projectId) return;
            setSyncedCloseProjectId(projectId);
            setSyncedCloseRevision((v) => v + 1);
        };
        // Another Gallery or Operations ended what this room was presenting.
        const noticeEndedElsewhere = (endedWallId: string) => {
            if (!lastGalleryBoundProjectRef.current || galleryEngine.endedHere(endedWallId)) return;
            toast('Presentation ended elsewhere', { id: 'presentation-ended-elsewhere' });
        };
        const updateCurrentGalleryBoundProject = (nextProjectId: string | null) => {
            const previousProjectId = lastGalleryBoundProjectRef.current;
            if (previousProjectId && nextProjectId && previousProjectId !== nextProjectId) {
                triggerSyncedCardClose(previousProjectId);
            }
            lastGalleryBoundProjectRef.current = nextProjectId;
        };
        // Another session now presents on this wall (a takeover, or the room's grant refused): the
        // card leaves full screen for the feed, which ends its controller, and the room is told.
        // A refused grant names its own card, even once this Gallery has stopped recording it.
        const loseWall = (loss: WallLoss = 'taken', projectId?: string) => {
            const lostProject = lastGalleryBoundProjectRef.current ?? projectId;
            if (!lostProject) return;
            triggerSyncedCardClose(lostProject);
            updateCurrentGalleryBoundProject(null);
            toast(WALL_LOSS_NOTICE[loss], { id: 'wall-lost' });
        };
        // Another Gallery in the room loaded its project over this one's (flow review 12).
        const presentGalleryProject = (nextWallId: string, projectId: string) => {
            const previous = lastGalleryBoundProjectRef.current;
            if (
                previous &&
                previous !== projectId &&
                !galleryEngine.shownHere(nextWallId, projectId)
            )
                toast(WALL_LOSS_NOTICE['other-gallery'], { id: 'wall-lost' });
            updateCurrentGalleryBoundProject(projectId);
        };
        loseWallRef.current = loseWall;
        const handleLiveBindingStatus = (
            nextWallId: string,
            bound: boolean,
            source?: 'live' | 'gallery' | 'signage',
            projectId?: string
        ) => {
            if (!wallId || nextWallId !== wallId) return;
            const isLiveBound = bound && source === 'live';
            const isContinuationOfCurrentProject =
                isLiveBound &&
                typeof projectId === 'string' &&
                projectId.length > 0 &&
                lastGalleryBoundProjectRef.current === projectId;
            if (isLiveBound && !liveBoundForTargetRef.current && !isContinuationOfCurrentProject) {
                setLiveSessionRevision((v) => v + 1);
            }
            liveBoundForTargetRef.current = isLiveBound;
        };

        const setWallBinding = (
            wallState:
                | {
                      wallId: string;
                      connectedNodes?: number;
                      bound: boolean;
                      projectId?: string;
                      commitId?: string;
                      slideId?: string;
                      source?: 'live' | 'gallery' | 'signage';
                  }
                | {
                      wallId: string;
                      connectedNodes?: number;
                      boundProjectId: string | null;
                      boundCommitId: string | null;
                      boundSlideId: string | null;
                      boundSource: 'live' | 'gallery' | 'signage' | null;
                  }
        ) => {
            queryClient.setQueryData<WallListEntry[]>(wallsQueryKey, (current) => {
                const list: WallListEntry[] = Array.isArray(current) ? [...current] : [];
                const idx = list.findIndex((wall) => wall.wallId === wallState.wallId);
                const existing: WallListEntry | undefined = idx >= 0 ? list[idx] : undefined;

                const next: WallListEntry = existing
                    ? { ...existing }
                    : {
                          wallId: wallState.wallId,
                          name: wallState.wallId,
                          connectedNodes:
                              typeof wallState.connectedNodes === 'number'
                                  ? wallState.connectedNodes
                                  : 0,
                          boundProjectId: null,
                          boundCommitId: null,
                          boundSlideId: null,
                          boundSource: null
                      };

                if ('bound' in wallState) {
                    next.boundProjectId = wallState.bound ? (wallState.projectId ?? null) : null;
                    next.boundCommitId = wallState.bound ? (wallState.commitId ?? null) : null;
                    next.boundSlideId = wallState.bound ? (wallState.slideId ?? null) : null;
                    next.boundSource = wallState.bound ? (wallState.source ?? null) : null;
                } else {
                    next.boundProjectId = wallState.boundProjectId;
                    next.boundCommitId = wallState.boundCommitId;
                    next.boundSlideId = wallState.boundSlideId;
                    next.boundSource = wallState.boundSource;
                }

                if (typeof wallState.connectedNodes === 'number') {
                    next.connectedNodes = wallState.connectedNodes;
                }

                if (idx >= 0) {
                    list[idx] = next;
                } else {
                    list.push(next);
                }
                return list;
            });
        };

        const unsubs = [
            galleryEngine.onGalleryState((snapshot) => {
                const currentWallId = useGalleryStore.getState().wallId;
                // An administrator may change the wall's format while this Gallery is open.
                if (currentWallId && snapshot.wallId === currentWallId)
                    queryClient.setQueryData<GalleryWall | null>(
                        galleryWallQueryOptions(currentWallId).queryKey,
                        (current) =>
                            current ? { ...current, layout: snapshot.layout ?? null } : current
                    );
                queryClient.setQueryData<WallListEntry[]>(wallsQueryKey, (current) => {
                    const byWallId = new Map(
                        (Array.isArray(current) ? current : []).map((wall) => [wall.wallId, wall])
                    );
                    for (const wall of snapshot.walls) {
                        const existing = byWallId.get(wall.wallId);
                        byWallId.set(wall.wallId, {
                            wallId: wall.wallId,
                            name: existing?.name ?? wall.wallId,
                            connectedNodes: wall.connectedNodes,
                            boundProjectId: wall.bound ? (wall.projectId ?? null) : null,
                            boundCommitId: wall.bound ? (wall.commitId ?? null) : null,
                            boundSlideId: wall.bound ? (wall.slideId ?? null) : null,
                            boundSource: wall.bound ? (wall.source ?? null) : null
                        });
                    }
                    return Array.from(byWallId.values());
                });
                if (currentWallId) {
                    const targetWall = snapshot.walls.find((wall) => wall.wallId === currentWallId);
                    if (targetWall) {
                        handleLiveBindingStatus(
                            targetWall.wallId,
                            targetWall.bound,
                            targetWall.source,
                            targetWall.projectId
                        );
                        const isGalleryBound =
                            targetWall.bound &&
                            targetWall.source === 'gallery' &&
                            Boolean(targetWall.projectId);
                        if (isGalleryBound && targetWall.projectId) {
                            presentGalleryProject(targetWall.wallId, targetWall.projectId);
                        } else if (targetWall.bound) {
                            loseWall();
                        } else {
                            const previouslyBoundProject = lastGalleryBoundProjectRef.current;
                            if (previouslyBoundProject)
                                triggerSyncedCardClose(previouslyBoundProject);
                            updateCurrentGalleryBoundProject(null);
                        }
                    } else {
                        handleLiveBindingStatus(currentWallId, false);
                        const previouslyBoundProject = lastGalleryBoundProjectRef.current;
                        if (previouslyBoundProject) triggerSyncedCardClose(previouslyBoundProject);
                        updateCurrentGalleryBoundProject(null);
                    }
                }
            }),
            galleryEngine.onProjectsChanged(() => {
                void queryClient
                    .invalidateQueries({ queryKey: publishedProjectsQueryKey })
                    .then(() => toast('Gallery updated', { id: 'gallery-updated' }));
            }),
            galleryEngine.onWallBindingChanged((event) => {
                setWallBinding({
                    wallId: event.wallId,
                    bound: event.bound,
                    projectId: event.projectId,
                    commitId: event.commitId,
                    slideId: event.slideId,
                    source: event.source
                });
                if (wallId && event.wallId === wallId) {
                    setAutoOpenRevision((v) => v + 1);
                    if (event.bound && event.source === 'gallery' && event.projectId) {
                        presentGalleryProject(event.wallId, event.projectId);
                    } else if (!event.bound) {
                        noticeEndedElsewhere(event.wallId);
                        const previouslyBoundProject = lastGalleryBoundProjectRef.current;
                        if (previouslyBoundProject) triggerSyncedCardClose(previouslyBoundProject);
                        updateCurrentGalleryBoundProject(null);
                    } else {
                        // Studio's live draft or a signage loop, even of this very project.
                        loseWall();
                    }
                }
                handleLiveBindingStatus(event.wallId, event.bound, event.source, event.projectId);
            }),
            galleryEngine.onWallUnbound((event) => {
                setWallBinding({
                    wallId: event.wallId,
                    bound: false
                });
                if (wallId && event.wallId === wallId) {
                    setAutoOpenRevision((v) => v + 1);
                    noticeEndedElsewhere(event.wallId);
                    const previouslyBoundProject = lastGalleryBoundProjectRef.current;
                    if (previouslyBoundProject) triggerSyncedCardClose(previouslyBoundProject);
                    updateCurrentGalleryBoundProject(null);
                }
                handleLiveBindingStatus(event.wallId, false);
            }),
            galleryEngine.onBindOverrideRequested((req) => {
                if (!wallId || req.wallId !== wallId) return;
                pendingOverrideIdRef.current = req.requestId;
                // The card announces the request itself; no toast repeats it (GAL-45).
                setPendingOverride({ ...req, clock: takeoverDeadline(req, Date.now()) });
            }),
            galleryEngine.onBindOverrideResult((result) => {
                if (result.requestId !== pendingOverrideIdRef.current) return;
                pendingOverrideIdRef.current = null;
                setPendingOverride(null);
                // A lapsed or withdrawn request disappears without a notice (decisions 45, 93).
                if (result.allow || result.reason === 'timeout' || result.reason === 'withdrawn')
                    return;
                toast.message(
                    result.reason === 'denied'
                        ? 'You kept the wall'
                        : result.reason === 'unknown_wall'
                          ? 'This wall no longer exists.'
                          : 'Couldn’t hand over the wall'
                );
            })
        ];
        return () => {
            for (const unsub of unsubs) unsub();
        };
    }, [galleryEngine, queryClient, wallId, viewerEmail]);

    useEffect(() => {
        const deviceId = deviceEnrollmentId?.trim();
        if (!enrollmentModeEnabled || !deviceId) return;
        let cancelled = false;
        Promise.resolve()
            .then(async () => {
                const identity = await getOrCreateDeviceIdentity('gallery');
                const signature = await identity.signPayload(deviceId);
                const payload = JSON.stringify({
                    did: deviceId,
                    sig: signature
                });
                return payload;
            })
            .then((payload) => {
                if (!cancelled) setEnrollmentPayload(payload);
            })
            .catch(() => {
                if (!cancelled) setEnrollmentPayload(null);
            });
        return () => {
            cancelled = true;
        };
    }, [deviceEnrollmentId, enrollmentModeEnabled]);

    useEffect(() => {
        if (!pendingOverride) return;
        // The 20 s window is strict (decision 38): the card goes when it lapses.
        const id = window.setTimeout(
            () => setPendingOverride((current) => (current === pendingOverride ? null : current)),
            Math.max(0, pendingOverride.clock.deadline - Date.now())
        );
        return () => window.clearTimeout(id);
    }, [pendingOverride]);

    useEffect(() => {
        if (typeof document === 'undefined') return;
        if (pendingOverride) {
            document.body.setAttribute('data-takeover-lock', '1');
            return () => {
                document.body.removeAttribute('data-takeover-lock');
            };
        }
        document.body.removeAttribute('data-takeover-lock');
    }, [pendingOverride]);

    useEffect(() => {
        if (typeof document === 'undefined') return;

        const updateMinimizedLeft = () => {
            const aside = filtersAsideRef.current;
            if (!aside) return;
            const left = Math.max(16, Math.round(aside.getBoundingClientRect().left));
            document.documentElement.style.setProperty('--gallery-minimized-left', `${left}px`);
        };

        updateMinimizedLeft();
        const rafId = window.requestAnimationFrame(updateMinimizedLeft);
        window.addEventListener('resize', updateMinimizedLeft);

        return () => {
            window.cancelAnimationFrame(rafId);
            window.removeEventListener('resize', updateMinimizedLeft);
            document.documentElement.style.removeProperty('--gallery-minimized-left');
        };
    }, []);

    const decideOverride = (allow: boolean) => {
        if (!galleryEngine || !pendingOverride) return;
        galleryEngine.decideBindOverride(pendingOverride.requestId, pendingOverride.wallId, allow);
        // The result toast ("You kept the wall", "This wall no longer exists.") follows from the server.
        setPendingOverride(null);
    };

    const projectsData: ProjectWithId[] = useMemo(
        () =>
            publishedProjects.flatMap((p) => {
                const defaultStage = p.stages.find(({ id }) => id === p.defaultStageId);
                const matchingStages = assignedWallLayout
                    ? p.stages.filter(
                          (stage) =>
                              !stage.archivedAt &&
                              stageLayoutsEqual(stage.layout, assignedWallLayout)
                      )
                    : [];
                const presentedStage = assignedWallLayout
                    ? matchingStages.length === 1
                        ? matchingStages[0]
                        : null
                    : defaultStage;
                if (!presentedStage?.publishedCommitId) return [];
                return {
                    id: p.id,
                    name: p.name,
                    author: p.authorOrganisation,
                    description: p.description,
                    tags: p.tags,
                    publishedCommitId: presentedStage.publishedCommitId,
                    customControlUrl: (p as { customControlUrl?: string }).customControlUrl,
                    customRenderUrl: (p as { customRenderUrl?: string | null }).customRenderUrl,
                    imageUrl: p.heroImages[0] ?? '',
                    blurhash: (p as { heroImageBlurhash?: string }).heroImageBlurhash,
                    sizes: (p as { heroImageSizes?: number[] }).heroImageSizes,
                    images: (() => {
                        const heroImages = Array.isArray(p.heroImages) ? p.heroImages : [];
                        const metaBySrc = new Map(
                            (
                                (
                                    p as {
                                        heroImageMeta?: Array<{
                                            src: string;
                                            blurhash?: string;
                                            sizes?: number[];
                                        }>;
                                    }
                                ).heroImageMeta ?? []
                            ).map((entry) => [entry.src, entry])
                        );

                        return heroImages.map((src) => {
                            const meta = metaBySrc.get(src);
                            return {
                                src,
                                blurhash: meta?.blurhash,
                                sizes: meta?.sizes
                            };
                        });
                    })()
                } satisfies ProjectWithId;
            }),
        [assignedWallLayout, publishedProjects]
    );

    const allTags = useMemo(() => {
        const tags = new Set<string>();
        for (const p of projectsData) {
            for (const t of p.tags) {
                tags.add(t);
            }
        }
        return Array.from(tags).sort((a, b) =>
            a.localeCompare(b, 'en-GB', { sensitivity: 'base', numeric: true })
        );
    }, [projectsData]);

    const visibleBuckets = useMemo(
        () => TAG_BUCKETS.filter((b) => allTags.some((t) => b.matches(t))),
        [allTags]
    );

    const visibleTags = useMemo(() => {
        if (!activeBucket) return allTags;
        const bucket = TAG_BUCKETS.find((b) => b.key === activeBucket);
        return bucket ? allTags.filter((t) => bucket.matches(t)) : allTags;
    }, [allTags, activeBucket]);

    const handleBucketClick = (key: TagBucketKey) => {
        setActiveBucket((prev) => (prev === key ? null : key));
        setActiveTag(null);
    };

    const handleClearAll = () => {
        setActiveTag(null);
        setActiveBucket(null);
    };

    const autoOpenProjectId = useMemo(() => {
        if (!wallId) return null;
        const targetWall = walls.find((wall) => wall.wallId === wallId);
        if (!targetWall?.boundProjectId) return null;
        const boundSource = (targetWall as { boundSource?: 'live' | 'gallery' | 'signage' | null })
            .boundSource;
        if (boundSource !== 'gallery') return null;
        return targetWall.boundProjectId;
    }, [wallId, walls]);

    const presentingProjectId =
        walls.find((wall) => wall.wallId === wallId && wall.boundSource === 'gallery')
            ?.boundProjectId ?? null;
    // A filter never unmounts the running presentation's card, nor its orb (decision 75).
    const filteredProjects = useMemo(() => {
        const list = activeTag
            ? projectsData.filter((p) => p.tags.includes(activeTag) || p.id === presentingProjectId)
            : projectsData;
        return [...list].sort((a, b) =>
            a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base', numeric: true })
        );
    }, [activeTag, projectsData, presentingProjectId]);

    const liveWall = walls.find((w) => w.wallId === wallId && w.boundSource === 'live');
    const autoOpenBindingSignature = useMemo(() => {
        if (!wallId) return null;
        const targetWall = walls.find((wall) => wall.wallId === wallId);
        if (!targetWall?.boundProjectId) return null;
        const boundSource = (targetWall as { boundSource?: 'live' | 'gallery' | 'signage' | null })
            .boundSource;
        if (boundSource !== 'gallery') return null;
        const withCommit = targetWall as {
            boundCommitId?: string | null;
            boundSlideId?: string | null;
        };
        return [
            wallId,
            targetWall.boundProjectId,
            withCommit.boundCommitId ?? '',
            withCommit.boundSlideId ?? '',
            boundSource ?? ''
        ].join(':');
    }, [wallId, walls]);

    const autoOpenSignal = useMemo(() => {
        if (!wallId || !autoOpenProjectId || !autoOpenBindingSignature) return null;
        return `wall:${wallId}:project:${autoOpenProjectId}:sig:${autoOpenBindingSignature}:rev:${autoOpenRevision}`;
    }, [wallId, autoOpenProjectId, autoOpenBindingSignature, autoOpenRevision]);

    const liveSessionStartedSignal = useMemo(() => {
        if (!wallId) return null;
        return `wall:${wallId}:live:${liveSessionRevision}`;
    }, [wallId, liveSessionRevision]);
    const syncedCloseSignal = useMemo(() => {
        if (!wallId || syncedCloseRevision <= 0) return null;
        return `wall:${wallId}:close:${syncedCloseProjectId}:rev:${syncedCloseRevision}`;
    }, [wallId, syncedCloseProjectId, syncedCloseRevision]);

    const boundProjectName = useMemo(() => {
        const bound = walls.find((wall) => wall.wallId === wallId)?.boundProjectId;
        return bound ? (publishedProjects.find((p) => p.id === bound)?.name ?? null) : null;
    }, [walls, wallId, publishedProjects]);

    if (galleryEnrollmentGateActive) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-8 bg-bg px-6 text-center">
                <QrCode
                    value={enrollmentPayload}
                    alt="Enrolment code"
                    width={240}
                    height={240}
                    className="size-60"
                />
                <div className="flex flex-col gap-2">
                    <p className="text-display font-medium text-text">Scan to enrol this Gallery</p>
                    <p className="font-mono text-ui text-text-3">
                        {deviceEnrollmentId?.slice(0, 8)}
                    </p>
                </div>
                <Logo className="absolute bottom-10 h-8 opacity-70" />
            </div>
        );
    }

    const chip =
        'h-control justify-center rounded-ctl px-3 text-ui touch-only:h-touch aria-pressed:border-line-3 aria-pressed:bg-press aria-pressed:text-text';

    return (
        <div className="flex h-full flex-col overflow-hidden bg-bg text-text">
            {device ? (
                <GalleryRoomHeader
                    wallName={wallName}
                    layout={assignedWallLayout}
                    onAbout={() => setAboutOpen(true)}
                />
            ) : wallId ? (
                <div className="flex h-bar shrink-0 items-center gap-3 px-gutter text-body font-medium">
                    {assignedWallLayout ? <WallGlyph wall={assignedWallLayout} size={5} /> : null}
                    <span className="truncate">{wallName}</span>
                </div>
            ) : null}
            {wallId && liveWall?.boundProjectId && liveWall.boundCommitId && (
                <LiveGalleryController
                    key={[
                        wallId,
                        liveWall.boundProjectId,
                        liveWall.boundCommitId,
                        autoOpenRevision
                    ].join(':')}
                    wall={wallId}
                    project={liveWall.boundProjectId}
                    commit={liveWall.boundCommitId}
                    slide={liveWall.boundSlideId ?? ''}
                />
            )}
            {pendingOverride ? (
                <TakeoverRequest
                    requester={pendingOverride.requesterName ?? null}
                    replaces={boundProjectName}
                    incoming={pendingOverride.source}
                    clock={pendingOverride.clock}
                    onDecide={decideOverride}
                />
            ) : null}
            {/* Below desktop width the filters sit in a bar above the feed (D01/D02 responsive states). */}
            <div className="flex min-h-0 flex-1 flex-col gap-gutter px-gutter pt-4 lg:flex-row">
                <aside
                    ref={filtersAsideRef}
                    aria-label="Filters"
                    className="flex w-full shrink-0 flex-col gap-3 lg:min-h-0 lg:w-60 xl:w-72"
                >
                    <div className="flex gap-1.5 lg:grid lg:grid-cols-3">
                        <Button
                            variant="ghost"
                            aria-pressed={!activeTag && !activeBucket}
                            onClick={handleClearAll}
                            className={chip}
                        >
                            All{' '}
                            <span className="text-text-3 tabular-nums">{projectsData.length}</span>
                        </Button>
                        {visibleBuckets.map((bucket) => (
                            <Button
                                key={bucket.key}
                                variant="ghost"
                                aria-pressed={activeBucket === bucket.key}
                                onClick={() => handleBucketClick(bucket.key)}
                                className={chip}
                            >
                                {bucket.key.replace('-', '–')}
                            </Button>
                        ))}
                    </div>
                    <div className="relative border-t border-line lg:min-h-0 lg:flex-1">
                        <div className="gallery-gradient pointer-events-none absolute inset-x-0 top-0 z-10 hidden h-3 bg-linear-to-b from-bg to-transparent lg:block" />
                        <div className="flex scrollbar-none gap-1 overflow-x-auto py-2 lg:h-full lg:flex-col lg:overflow-x-visible lg:overflow-y-auto lg:py-3">
                            <AnimatePresence mode="popLayout" initial={false}>
                                {visibleTags.map((tag) => (
                                    <motion.div
                                        key={tag}
                                        layout
                                        initial={{ opacity: 0, scale: 0.95 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.95 }}
                                        transition={{
                                            type: 'spring',
                                            duration: 0.3,
                                            bounce: 0.2
                                        }}
                                        className="shrink-0 lg:w-full"
                                    >
                                        <Button
                                            variant="ghost"
                                            aria-pressed={activeTag === tag}
                                            onClick={() =>
                                                setActiveTag((current) =>
                                                    current === tag ? null : tag
                                                )
                                            }
                                            className="h-control w-full justify-start px-3 text-ui aria-pressed:bg-press aria-pressed:text-text touch-only:h-touch"
                                        >
                                            {tag}
                                        </Button>
                                    </motion.div>
                                ))}
                            </AnimatePresence>
                        </div>
                        <div className="gallery-gradient pointer-events-none absolute inset-x-0 bottom-0 z-10 hidden h-4 bg-linear-to-t from-bg to-transparent lg:block" />
                    </div>
                </aside>
                <main className="relative min-h-0 w-full flex-1">
                    <div className="gallery-gradient pointer-events-none absolute inset-x-0 top-0 z-10 h-4 bg-linear-to-b from-bg to-transparent" />
                    <div className="h-full scrollbar-none overflow-y-auto pt-2 pb-12">
                        {filteredProjects.length === 0 ? (
                            <EmptyState
                                icon={ImagesIcon}
                                title={
                                    projectsData.length === 0
                                        ? 'No published projects yet'
                                        : 'Nothing matches this filter'
                                }
                                body={
                                    projectsData.length === 0
                                        ? 'Projects appear here once they are published for this wall.'
                                        : undefined
                                }
                            />
                        ) : (
                            <div className="grid gap-x-5 gap-y-7 min-[2400px]:grid-cols-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                                {/* The server-rendered cards are the first paint; only filtering animates. */}
                                <AnimatePresence mode="popLayout" initial={false}>
                                    {filteredProjects.map((project) => (
                                        <motion.div
                                            key={project.id}
                                            className="relative"
                                            layout
                                            initial={{ opacity: 0, scale: 0.95 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.95 }}
                                            transition={{
                                                type: 'spring',
                                                duration: 0.3,
                                                bounce: 0.2
                                            }}
                                        >
                                            <GalleryProjectCard
                                                bindings={walls}
                                                project={project}
                                                wallName={wallName}
                                                layout={assignedWallLayout}
                                                presenting={presentingProjectId === project.id}
                                                autoOpenSignal={
                                                    autoOpenProjectId === project.id
                                                        ? autoOpenSignal
                                                        : null
                                                }
                                                forceDemoteFullscreenSignal={
                                                    liveSessionStartedSignal
                                                }
                                                forceCloseMinimizedSignal={liveSessionStartedSignal}
                                                onWallLost={handleWallLost}
                                                forceCloseSignal={
                                                    syncedCloseProjectId === project.id
                                                        ? syncedCloseSignal
                                                        : null
                                                }
                                            />
                                        </motion.div>
                                    ))}
                                </AnimatePresence>
                            </div>
                        )}
                    </div>
                    <div className="gallery-gradient pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6 bg-linear-to-t from-bg to-transparent" />
                </main>
            </div>
            {device ? (
                <GalleryFooterLine onAbout={() => setAboutOpen(true)} onNotice={openNotice} />
            ) : null}
            <AboutScreenDialog
                open={aboutOpen}
                onOpenChange={setAboutOpen}
                wallName={wallName}
                layout={assignedWallLayout}
                onNotice={openNotice}
            />
            <GalleryLegalDialog notice={legalNotice} onClose={() => setLegalNotice(null)} />
        </div>
    );
}
