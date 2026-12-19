import {
    CircleNotchIcon,
    InfoIcon,
    PlayIcon,
    SignInIcon,
    WarningIcon,
    XIcon
} from '@phosphor-icons/react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { cn } from '../lib/utils';
import { Badge } from './badge';
import { Button, buttonVariants } from './button';
import {
    ControllerActions,
    GALLERY_CONTROLLER_MESSAGE,
    type GalleryControllerAction
} from './controller-actions';
import {
    MorphingDialog,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogDescription,
    MorphingDialogImage,
    MorphingDialogSubtitle,
    MorphingDialogTitle,
    MorphingDialogTrigger,
    NonMorphingDialogImage,
    useMorphingDialog
} from './morphing-dialog';
import { WallGlyph, type WallGeometry } from './wall-glyph';

export interface Project {
    name: string;
    author: string;
    description: string;
    tags: string[];
    imageUrl?: string;
    blurhash?: string;
    sizes?: number[];
    images?: Array<{
        src: string;
        blurhash?: string;
        sizes?: number[];
    }>;
    customControlUrl?: string;
    customRenderUrl?: string | null;
}

export type ControllerGrant =
    | string
    | {
          token: string;
          expiresAt: number;
          revision: number;
          launchId?: string;
          watch?: (refresh: (revision: number) => void) => () => void;
      }
    /** The wall is no longer this card's: never ask again. */
    | { refused: true }
    | null
    | void;

/**
 * What a controller grant attempt leads to: `use` a token; `stop` for good on a refusal, whatever
 * the Gallery still records about its wall; `retry` later when a grant was held and lapsed; else
 * `failed`, which the card says.
 */
export function afterGrant(
    grant: ControllerGrant,
    held: boolean
): 'use' | 'stop' | 'retry' | 'failed' {
    if (grant && typeof grant === 'object' && 'refused' in grant) return 'stop';
    if (grant) return 'use';
    return held ? 'retry' : 'failed';
}

interface ProjectCardProps {
    project: Project;
    /** The Gallery's own wall (decision 21: a Gallery drives only its own wall). */
    wallId?: string | null;
    wallName?: string | null;
    /** The wall's format, shown on the details image. */
    format?: WallGeometry | null;
    /** This project is presenting on the wall now. */
    presenting?: boolean;
    autoOpenSignal?: string | number | null;
    forceDemoteFullscreenSignal?: string | number | null;
    forceCloseMinimizedSignal?: string | number | null;
    forceCloseSignal?: string | number | null;
    /** Show on wall (decision 8). Rejects with a readable reason when nothing changed. */
    onShowOnWall?: () => Promise<void>;
    /** Hold to end: the wall goes dark at once (decision 28); the caller offers Undo. */
    onEnd?: () => void;
    onControllerTokenRequest?: (launchId?: string) => Promise<ControllerGrant>;
    /** Why Show on wall is unavailable here, for visitors (GAL-P44). */
    showUnavailableMessage?: string;
    /** Where a signed-out visitor signs in to show this; replaces the disabled action. */
    signInHref?: string;
}

function buildControllerUrl(
    customControlUrl: string | undefined,
    wallId: string,
    portalToken?: string | null
): string {
    const fallback = `/controller?l=gallery&w=${encodeURIComponent(wallId)}`;
    const withPortalToken = (input: string) => {
        if (!portalToken) return input;
        try {
            const isAbsolute = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(input);
            const url = new URL(input, 'http://local');
            if (!url.searchParams.has('_gem_t')) url.searchParams.set('_gem_t', portalToken);
            if (!url.searchParams.has('_viz_t')) url.searchParams.set('_viz_t', portalToken);
            if (isAbsolute) return url.toString();
            return `${url.pathname}${url.search}${url.hash}`;
        } catch {
            return input;
        }
    };
    const raw = customControlUrl?.trim();
    if (!raw) return withPortalToken(fallback);

    const withTokens = raw
        .replaceAll('{wallId}', encodeURIComponent(wallId))
        .replaceAll('{mountLocation}', 'gallery');

    try {
        const isAbsolute = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(withTokens);
        const url = new URL(withTokens, 'http://local');

        if (!url.searchParams.has('l')) url.searchParams.set('l', 'gallery');
        if (!url.searchParams.has('w')) url.searchParams.set('w', wallId);
        if (portalToken && !url.searchParams.has('_gem_t'))
            url.searchParams.set('_gem_t', portalToken);
        if (portalToken && !url.searchParams.has('_viz_t'))
            url.searchParams.set('_viz_t', portalToken);

        if (isAbsolute) return url.toString();
        return `${url.pathname}${url.search}${url.hash}`;
    } catch {
        return withPortalToken(fallback);
    }
}

/** The neutral Presenting chip: magenta LIVE stays Studio's (GAL-15). */
function PresentingChip({ overImage = false }: { overImage?: boolean }) {
    return (
        <span
            className={cn(
                'inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium',
                overImage
                    ? 'absolute top-3 left-3 z-10 bg-scrim text-on-stage backdrop-blur-sm'
                    : 'border border-line text-text-2'
            )}
        >
            Presenting
        </span>
    );
}

function FormatChip({ format }: { format: WallGeometry }) {
    return (
        <span className="absolute bottom-3 left-3 z-10 inline-flex h-7 items-center gap-2 rounded-full bg-scrim px-2.5 text-xs font-medium text-on-stage backdrop-blur-sm">
            <WallGlyph wall={format} size={3} />
            {format.columns} × {format.rows}
        </span>
    );
}

function ProjectAbout({ project }: { project: Project }) {
    return (
        <div className="flex flex-col gap-3">
            <MorphingDialogImage
                src={project.imageUrl}
                blurhash={project.blurhash}
                sizes={project.sizes}
                images={project.images}
                alt={project.name}
                state="opened"
                className="aspect-[2.15/1] h-auto w-full rounded-box object-cover"
            />
            <div>
                <div className="text-title font-semibold">{project.name}</div>
                <div className="text-ui text-text-2">{project.author}</div>
            </div>
            {project.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                    {project.tags.map((tag) => (
                        <Badge key={tag} variant="secondary">
                            {tag}
                        </Badge>
                    ))}
                </div>
            ) : null}
            <p className="text-body text-text-2">{project.description}</p>
        </div>
    );
}

function ProjectCardDialogBody({
    project,
    wallId,
    wallName,
    format,
    presenting,
    autoOpenSignal,
    onShowOnWall,
    onControllerTokenRequest,
    showUnavailableMessage,
    signInHref,
    onActiveWallIdChange,
    releaseWallSignal
}: ProjectCardProps & {
    onActiveWallIdChange: (wallId: string | null) => void;
    /** Another session took the wall: this card no longer holds it, so closing it ends nothing. */
    releaseWallSignal?: string | number | null;
}) {
    const reasonId = useId();
    const { state, fullscreen, minimize, close } = useMorphingDialog();
    const nativeFrame = useRef<HTMLIFrameElement>(null);
    const showInFlightRef = useRef(false);
    const [isShowing, setIsShowing] = useState(false);
    const [showError, setShowError] = useState<string | null>(null);
    const [activeWallId, setActiveWallId] = useState<string | null>(null);
    const [controllerPortalToken, setControllerPortalToken] = useState<string | null>(null);
    const [grantFailed, setGrantFailed] = useState(false);
    // Bumped by Try again to request the controller's grant afresh after it failed.
    const [grantAttempt, setGrantAttempt] = useState(0);
    const [aboutOpen, setAboutOpen] = useState(false);

    const hasController = Boolean(activeWallId);
    const isFullscreen = state === 'fullscreen';
    const customController = Boolean(project.customControlUrl?.trim());

    useEffect(() => {
        if (!activeWallId || !onControllerTokenRequest) {
            setControllerPortalToken(null);
            setGrantFailed(false);
            return;
        }

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;
        let revision: number | undefined;
        let launchId: string | undefined;
        let detach: (() => void) | undefined;
        let attempt = 0;
        let requestedRevision = 0;
        setControllerPortalToken(null);
        setGrantFailed(false);
        const request = async () => {
            clearTimeout(timer);
            const current = ++attempt;
            try {
                const grant = await onControllerTokenRequest(launchId);
                if (cancelled || current !== attempt) return;
                const next = afterGrant(grant, revision !== undefined);
                if (next === 'stop') {
                    setControllerPortalToken(null);
                    return;
                }
                if (!grant || (typeof grant === 'object' && 'refused' in grant))
                    throw Error('Grant unavailable');
                if (typeof grant === 'string') {
                    setControllerPortalToken(grant);
                    return;
                }
                if (revision === undefined) setControllerPortalToken(grant.token);
                else if (launchId ? grant.launchId !== launchId : revision !== grant.revision) {
                    setControllerPortalToken(null);
                    return;
                } else
                    nativeFrame.current?.contentWindow?.postMessage(
                        { type: 'vizzy:renew', wallId: activeWallId, token: grant.token },
                        window.location.origin
                    );
                revision = grant.revision;
                launchId = grant.launchId;
                if (!customController && launchId)
                    detach ??= grant.watch?.((next) => {
                        // The same binding is also announced on every screen join and disconnect.
                        if (next <= Math.max(revision ?? 0, requestedRevision)) return;
                        requestedRevision = next;
                        void request();
                    });
                if (!customController)
                    timer = setTimeout(
                        request,
                        Math.max(1000, grant.expiresAt - Date.now() - 300000)
                    );
            } catch {
                if (cancelled || current !== attempt) return;
                if (afterGrant(null, revision !== undefined) === 'retry')
                    timer = setTimeout(request, 30000);
                else setGrantFailed(true);
            }
        };
        void request();
        return () => {
            cancelled = true;
            detach?.();
            clearTimeout(timer);
        };
    }, [activeWallId, grantAttempt, onControllerTokenRequest, customController]);

    const handleShowOnWall = async () => {
        if (!onShowOnWall || !wallId || showInFlightRef.current) return;
        showInFlightRef.current = true;
        setIsShowing(true);
        setShowError(null);
        try {
            await onShowOnWall();
            setActiveWallId(wallId);
            fullscreen();
        } catch (error) {
            setShowError(
                error instanceof Error && error.message ? error.message : 'Nothing changed.'
            );
        } finally {
            setIsShowing(false);
            showInFlightRef.current = false;
        }
    };

    useEffect(() => {
        if (!autoOpenSignal || !wallId) return;
        setActiveWallId(wallId);
    }, [autoOpenSignal, wallId]);

    useEffect(() => {
        if (!isFullscreen || !wallId || activeWallId === wallId) return;
        setActiveWallId(wallId);
    }, [isFullscreen, wallId, activeWallId]);

    // A closed card has ended its presentation; the next Show on wall starts a new one, so
    // ending that one ends it on the wall too.
    useEffect(() => {
        if (state === 'closed') setActiveWallId(null);
    }, [state]);

    const lastReleaseWallSignal = useRef(releaseWallSignal);
    useEffect(() => {
        if (Object.is(lastReleaseWallSignal.current, releaseWallSignal)) return;
        lastReleaseWallSignal.current = releaseWallSignal;
        if (releaseWallSignal !== null && releaseWallSignal !== undefined) setActiveWallId(null);
    }, [releaseWallSignal]);

    useEffect(() => {
        onActiveWallIdChange(activeWallId);
    }, [activeWallId, onActiveWallIdChange]);

    const controllerUrl = useMemo(() => {
        if (!activeWallId) return '';
        if (onControllerTokenRequest && !controllerPortalToken) return '';
        return buildControllerUrl(project.customControlUrl, activeWallId, controllerPortalToken);
    }, [activeWallId, controllerPortalToken, project.customControlUrl, onControllerTokenRequest]);

    // The standard controller's side bar lives inside its frame and posts its actions here.
    useEffect(() => {
        if (!isFullscreen) return;
        const receive = ({ origin, source, data }: MessageEvent) => {
            if (
                origin !== window.location.origin ||
                !nativeFrame.current ||
                source !== nativeFrame.current.contentWindow ||
                data?.type !== GALLERY_CONTROLLER_MESSAGE
            )
                return;
            const action = data.action as GalleryControllerAction;
            if (action === 'minimise') minimize();
            else if (action === 'end') close();
        };
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
    }, [isFullscreen, minimize, close]);

    if (isFullscreen && hasController) {
        // The standard controller draws its own side bar; a custom one, or none, gets this one.
        const ownSideBar = customController || !controllerUrl;
        return (
            <div className="flex h-full min-h-0 flex-col">
                <header className="flex h-16 shrink-0 items-center gap-2 pr-4 pl-6">
                    {/* Not a shared element: a card opened straight to full screen (a takeover)
                        would leave a morphing title transparent until the next render. */}
                    <h2 className="min-w-0 truncate text-title font-semibold">{project.name}</h2>
                    <Button
                        variant="ghost"
                        size="icon-touch"
                        aria-label="About this presentation"
                        aria-pressed={aboutOpen}
                        onClick={() => setAboutOpen((open) => !open)}
                    >
                        <InfoIcon className="size-5" />
                    </Button>
                    <span className="flex-1" />
                    {presenting ? <PresentingChip /> : null}
                </header>
                <div className="flex min-h-0 flex-1">
                    {aboutOpen ? (
                        <aside className="w-96 shrink-0 overflow-y-auto border-r border-line px-6 pb-6">
                            <ProjectAbout project={project} />
                        </aside>
                    ) : null}
                    <div className="relative min-w-0 flex-1">
                        {controllerUrl ? (
                            <iframe
                                ref={nativeFrame}
                                title={`Controller for ${project.name}`}
                                src={controllerUrl}
                                className="h-full w-full border-0 bg-bg"
                            />
                        ) : (
                            <div className="grid h-full place-items-center p-8 text-center">
                                {grantFailed ? (
                                    <div className="flex max-w-md flex-col items-center gap-2">
                                        <WarningIcon className="size-7 text-warn" aria-hidden />
                                        <p className="text-body font-semibold">
                                            The controller couldn’t connect
                                        </p>
                                        <p className="text-ui text-text-2">
                                            The presentation is still on the wall. Try again, or end
                                            it from the side bar.
                                        </p>
                                        <Button
                                            variant="outline"
                                            size="touch"
                                            className="mt-2"
                                            onClick={() => setGrantAttempt((n) => n + 1)}
                                        >
                                            Try again
                                        </Button>
                                    </div>
                                ) : (
                                    <p className="flex items-center gap-3 text-ui text-text-2">
                                        <CircleNotchIcon className="size-5 animate-spin" />
                                        Connecting to wall…
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                    {ownSideBar ? (
                        <aside className="flex w-60 shrink-0 flex-col justify-end border-l border-line p-2">
                            <ControllerActions onMinimise={minimize} onEnd={close} />
                        </aside>
                    ) : null}
                </div>
            </div>
        );
    }

    return (
        <>
            <div className="relative">
                <MorphingDialogImage
                    src={project.imageUrl}
                    blurhash={project.blurhash}
                    sizes={project.sizes}
                    images={project.images}
                    alt={project.name}
                    state="opened"
                    className="aspect-[2.15/1] h-auto w-full object-cover"
                />
                {format ? <FormatChip format={format} /> : null}
                {presenting ? <PresentingChip overImage /> : null}
                <button
                    type="button"
                    aria-label="Close"
                    onClick={close}
                    className="absolute top-3 right-3 z-10 grid size-touch place-items-center rounded-full bg-scrim text-on-stage backdrop-blur-sm hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-accent"
                >
                    <XIcon className="size-5" />
                </button>
            </div>
            <div className="flex flex-col gap-3 p-6">
                <div>
                    <MorphingDialogTitle className="text-title font-semibold">
                        {project.name}
                    </MorphingDialogTitle>
                    <MorphingDialogSubtitle className="text-ui text-text-2">
                        {project.author}
                    </MorphingDialogSubtitle>
                </div>
                <MorphingDialogDescription
                    disableLayoutAnimation
                    className="flex flex-col gap-3"
                    variants={{
                        initial: { opacity: 0, y: 24 },
                        animate: { opacity: 1, y: 0 },
                        exit: { opacity: 0, y: 24 }
                    }}
                >
                    <p className="text-body text-text-2">{project.description}</p>
                    {project.tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                            {project.tags.map((tag) => (
                                <Badge key={tag} variant="secondary">
                                    {tag}
                                </Badge>
                            ))}
                        </div>
                    ) : null}
                    <div className="mt-2 flex min-h-touch-primary items-center justify-end gap-4">
                        {onShowOnWall && wallId ? (
                            isShowing ? (
                                <p
                                    role="status"
                                    className="flex flex-1 items-center gap-3 text-ui text-text-2"
                                >
                                    <CircleNotchIcon className="size-5 animate-spin" />
                                    Showing on {wallName ?? 'the wall'}…
                                </p>
                            ) : showError ? (
                                <>
                                    <div role="alert" className="flex flex-1 items-start gap-3">
                                        <WarningIcon className="mt-0.5 size-5 shrink-0 text-warn" />
                                        <div>
                                            <p className="text-ui font-semibold">
                                                Couldn’t show it on the wall
                                            </p>
                                            <p className="text-xs text-text-2">{showError}</p>
                                        </div>
                                    </div>
                                    <Button
                                        variant="secondary"
                                        size="touch"
                                        onClick={() => void handleShowOnWall()}
                                    >
                                        Retry
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    size="touch-primary"
                                    onClick={() => void handleShowOnWall()}
                                >
                                    <PlayIcon weight="fill" />
                                    Show on wall
                                </Button>
                            )
                        ) : showUnavailableMessage && signInHref ? (
                            // A visitor signs in here, in place (GAL-P44).
                            <>
                                <p className="flex-1 text-ui text-text-2">
                                    {showUnavailableMessage}
                                </p>
                                <a
                                    href={signInHref}
                                    className={buttonVariants({ size: 'touch-primary' })}
                                >
                                    <SignInIcon />
                                    Sign in
                                </a>
                            </>
                        ) : showUnavailableMessage ? (
                            // Never silently absent: the action stays visible, disabled, with its reason.
                            <>
                                <p id={`${reasonId}`} className="flex-1 text-ui text-text-2">
                                    {showUnavailableMessage}
                                </p>
                                <Button
                                    size="touch-primary"
                                    disabled
                                    aria-describedby={`${reasonId}`}
                                >
                                    <PlayIcon weight="fill" />
                                    Show on wall
                                </Button>
                            </>
                        ) : null}
                    </div>
                </MorphingDialogDescription>
            </div>
        </>
    );
}

export function ProjectCard({
    project,
    autoOpenSignal,
    forceDemoteFullscreenSignal,
    forceCloseMinimizedSignal,
    forceCloseSignal,
    onEnd,
    presenting,
    ...rest
}: ProjectCardProps) {
    const activeWallIdRef = useRef<string | null>(null);
    const prevDialogStateRef = useRef<'closed' | 'expanded' | 'fullscreen' | 'minimized'>('closed');
    const skipEndOnNextCloseRef = useRef(false);
    const lastExternalCloseMinimizedSignalRef = useRef<string | number | null | undefined>(
        undefined
    );
    const lastExternalCloseSignalRef = useRef<string | number | null | undefined>(undefined);
    // A presentation's card closes from full screen or the orb with no shared element to morph
    // back from, which strands the card's title and organisation hidden. Remount them then.
    const [cardEpoch, setCardEpoch] = useState(0);
    const presentedRef = useRef(false);

    useEffect(() => {
        if (forceCloseMinimizedSignal === null || forceCloseMinimizedSignal === undefined) {
            lastExternalCloseMinimizedSignalRef.current = forceCloseMinimizedSignal;
            return;
        }
        if (Object.is(lastExternalCloseMinimizedSignalRef.current, forceCloseMinimizedSignal))
            return;
        lastExternalCloseMinimizedSignalRef.current = forceCloseMinimizedSignal;
        if (prevDialogStateRef.current === 'minimized') {
            skipEndOnNextCloseRef.current = true;
        }
    }, [forceCloseMinimizedSignal]);

    useEffect(() => {
        if (forceCloseSignal === null || forceCloseSignal === undefined) {
            lastExternalCloseSignalRef.current = forceCloseSignal;
            return;
        }
        if (Object.is(lastExternalCloseSignalRef.current, forceCloseSignal)) return;
        lastExternalCloseSignalRef.current = forceCloseSignal;
        if (
            prevDialogStateRef.current === 'fullscreen' ||
            prevDialogStateRef.current === 'minimized'
        ) {
            skipEndOnNextCloseRef.current = true;
        }
    }, [forceCloseSignal]);

    const handleActiveWallIdChange = useCallback((wallId: string | null) => {
        activeWallIdRef.current = wallId;
    }, []);

    // Closing a running presentation's card ends it: only Hold to end closes it (Esc minimises).
    const handleDialogStateChange = useCallback(
        (state: 'closed' | 'expanded' | 'fullscreen' | 'minimized') => {
            const prev = prevDialogStateRef.current;
            prevDialogStateRef.current = state;

            if (state === 'fullscreen' || state === 'minimized') presentedRef.current = true;
            else if (state === 'closed' && presentedRef.current) {
                presentedRef.current = false;
                setCardEpoch((epoch) => epoch + 1);
            }
            if (state !== 'closed' || prev === 'closed') return;
            const activeWallId = activeWallIdRef.current;
            activeWallIdRef.current = null;
            if (skipEndOnNextCloseRef.current) {
                skipEndOnNextCloseRef.current = false;
                return;
            }
            if (activeWallId) onEnd?.();
        },
        [onEnd]
    );

    return (
        <MorphingDialog
            forceOpenSignal={autoOpenSignal}
            forceDemoteFullscreenSignal={forceDemoteFullscreenSignal}
            forceCloseMinimizedSignal={forceCloseMinimizedSignal}
            forceCloseSignal={forceCloseSignal}
            onStateChange={handleDialogStateChange}
            transition={{
                type: 'spring',
                bounce: 0.05,
                duration: 0.25
            }}
        >
            <div className="pointer-events-none absolute inset-0 z-0 flex flex-col gap-3">
                <NonMorphingDialogImage
                    src={project.imageUrl}
                    blurhash={project.blurhash}
                    sizes={project.sizes}
                    images={project.images}
                    alt={project.name}
                    state="closed"
                    className="aspect-video h-auto w-full rounded-box object-cover"
                />
            </div>
            <MorphingDialogTrigger
                label={project.name}
                style={{ borderRadius: '8px' }}
                className="group/card relative isolate flex w-full flex-col gap-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
                <div className="relative w-full">
                    <MorphingDialogImage
                        src={project.imageUrl}
                        blurhash={project.blurhash}
                        sizes={project.sizes}
                        images={project.images}
                        alt={project.name}
                        state="closed"
                        className="aspect-video h-auto w-full rounded-box object-cover"
                    />
                    {presenting ? <PresentingChip overImage /> : null}
                </div>
                <div className="flex w-full flex-col gap-1 px-0.5">
                    <MorphingDialogTitle
                        key={`title-${cardEpoch}`}
                        className="text-body font-semibold text-text"
                    >
                        {project.name}
                    </MorphingDialogTitle>
                    <MorphingDialogSubtitle
                        key={`subtitle-${cardEpoch}`}
                        className="text-ui text-text-2"
                    >
                        {project.author}
                    </MorphingDialogSubtitle>
                    {project.tags.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {project.tags.slice(0, 3).map((tag) => (
                                <Badge key={tag} variant="secondary">
                                    {tag}
                                </Badge>
                            ))}
                            {project.tags.length > 3 ? (
                                <Badge variant="outline">+{project.tags.length - 3}</Badge>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            </MorphingDialogTrigger>
            <MorphingDialogContainer>
                <MorphingDialogContent
                    style={{ borderRadius: '16px' }}
                    className="pointer-events-auto relative isolate mx-auto flex h-auto w-[min(40rem,calc(100vw-2rem))] flex-col overflow-hidden bg-raised text-text shadow-sheet"
                    minimizedImage={
                        project.images?.[0] ??
                        (project.imageUrl
                            ? {
                                  src: project.imageUrl,
                                  blurhash: project.blurhash,
                                  sizes: project.sizes
                              }
                            : undefined)
                    }
                    minimizedLabel={project.name}
                >
                    <ProjectCardDialogBody
                        project={project}
                        presenting={presenting}
                        autoOpenSignal={autoOpenSignal}
                        onActiveWallIdChange={handleActiveWallIdChange}
                        releaseWallSignal={forceDemoteFullscreenSignal}
                        {...rest}
                    />
                </MorphingDialogContent>
            </MorphingDialogContainer>
        </MorphingDialog>
    );
}
