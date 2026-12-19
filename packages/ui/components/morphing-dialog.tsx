'use client';

import { ArrowsOutSimpleIcon } from '@phosphor-icons/react';
import useClickOutside from '@repo/ui/hooks/use-click-outside';
import { cn } from '@repo/ui/lib/utils';
import {
    motion,
    AnimatePresence,
    MotionConfig,
    Transition,
    Variant,
    useReducedMotion
} from 'motion/react';
import React, { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Blurhash } from 'react-blurhash';
import { createPortal } from 'react-dom';

import AnimatedBlurPattern from './blur-pattern';
import { ProjectImage } from './project-image';

export type MorphingDialogState = 'closed' | 'expanded' | 'fullscreen' | 'minimized';

export type MorphingDialogContextType = {
    state: MorphingDialogState;
    setState: React.Dispatch<React.SetStateAction<MorphingDialogState>>;
    isOpen: boolean;
    setIsOpen: React.Dispatch<React.SetStateAction<boolean>>;
    expand: () => void;
    fullscreen: () => void;
    minimize: () => void;
    close: () => void;
    consumeTriggerCloseGuard: () => boolean;
    uniqueId: string;
    triggerRef: React.RefObject<HTMLButtonElement | null>;
};

const MorphingDialogContext = React.createContext<MorphingDialogContextType | null>(null);
const dialogStateRegistry = new Map<string, MorphingDialogState>();

function hasCompetingExpandedDialog(currentId: string): boolean {
    for (const [id, state] of dialogStateRegistry) {
        if (id === currentId) continue;
        if (state === 'expanded') {
            return true;
        }
    }
    return false;
}

function useMorphingDialog() {
    const context = useContext(MorphingDialogContext);
    if (!context) {
        throw new Error('useMorphingDialog must be used within a MorphingDialogProvider');
    }
    return context;
}

export type MorphingDialogProviderProps = {
    children: React.ReactNode;
    transition?: Transition;
    defaultState?: MorphingDialogState;
    onStateChange?: (state: MorphingDialogState) => void;
    forceOpenSignal?: string | number | null;
    forceDemoteFullscreenSignal?: string | number | null;
    forceCloseMinimizedSignal?: string | number | null;
    forceCloseSignal?: string | number | null;
};

function MorphingDialogProvider({
    children,
    transition,
    defaultState = 'closed',
    onStateChange,
    forceOpenSignal,
    forceDemoteFullscreenSignal,
    forceCloseMinimizedSignal,
    forceCloseSignal
}: MorphingDialogProviderProps) {
    const [state, setState] = useState<MorphingDialogState>(defaultState);
    const lastForceOpenSignalRef = useRef<string | number | null | undefined>(undefined);
    const lastForceDemoteSignalRef = useRef<string | number | null | undefined>(undefined);
    const lastForceCloseMinimizedSignalRef = useRef<string | number | null | undefined>(undefined);
    const lastForceCloseSignalRef = useRef<string | number | null | undefined>(undefined);
    const closeRafRef = useRef<number | null>(null);
    const closeLockRef = useRef(false);
    const triggerCloseGuardRef = useRef(false);
    const triggerCloseGuardRafRef = useRef<number | null>(null);
    const uniqueId = useId();
    const triggerRef = useRef<HTMLButtonElement>(null!);
    const isOpen = state !== 'closed';
    const setIsOpen = useCallback((next: React.SetStateAction<boolean>) => {
        setState((prev) => {
            const resolved = typeof next === 'function' ? next(prev !== 'closed') : next;
            if (resolved) {
                return prev === 'closed' ? 'expanded' : prev;
            }
            return 'closed';
        });
    }, []);
    const expand = useCallback(() => setState('expanded'), []);
    const fullscreen = useCallback(() => setState('fullscreen'), []);
    const minimize = useCallback(() => setState('minimized'), []);
    const close = useCallback(() => {
        if (closeLockRef.current) return;
        closeLockRef.current = true;
        triggerCloseGuardRef.current = true;
        if (triggerCloseGuardRafRef.current) {
            cancelAnimationFrame(triggerCloseGuardRafRef.current);
        }
        triggerCloseGuardRafRef.current = requestAnimationFrame(() => {
            triggerCloseGuardRef.current = false;
            triggerCloseGuardRafRef.current = null;
        });

        setState((prev) => {
            if (prev === 'fullscreen' || prev === 'minimized') {
                if (closeRafRef.current) cancelAnimationFrame(closeRafRef.current);
                closeRafRef.current = requestAnimationFrame(() => {
                    setState('closed');
                    closeRafRef.current = null;
                    closeLockRef.current = false;
                });
                return 'expanded';
            }

            requestAnimationFrame(() => {
                closeLockRef.current = false;
            });
            return 'closed';
        });
    }, []);

    const consumeTriggerCloseGuard = useCallback(() => {
        if (!triggerCloseGuardRef.current) return false;
        triggerCloseGuardRef.current = false;
        return true;
    }, []);

    useEffect(() => {
        return () => {
            if (closeRafRef.current) {
                cancelAnimationFrame(closeRafRef.current);
                closeRafRef.current = null;
            }
            if (triggerCloseGuardRafRef.current) {
                cancelAnimationFrame(triggerCloseGuardRafRef.current);
                triggerCloseGuardRafRef.current = null;
            }
            closeLockRef.current = false;
            triggerCloseGuardRef.current = false;
        };
    }, []);

    const contextValue = useMemo(
        () => ({
            state,
            setState,
            isOpen,
            setIsOpen,
            expand,
            fullscreen,
            minimize,
            close,
            consumeTriggerCloseGuard,
            uniqueId,
            triggerRef
        }),
        [
            state,
            isOpen,
            setIsOpen,
            expand,
            fullscreen,
            minimize,
            close,
            consumeTriggerCloseGuard,
            uniqueId
        ]
    );

    useEffect(() => {
        onStateChange?.(state);
    }, [state, onStateChange]);

    useEffect(() => {
        dialogStateRegistry.set(uniqueId, state);
        return () => {
            dialogStateRegistry.delete(uniqueId);
        };
    }, [uniqueId, state]);

    useEffect(() => {
        if (forceOpenSignal === null || forceOpenSignal === undefined) {
            lastForceOpenSignalRef.current = forceOpenSignal;
            return;
        }
        if (Object.is(lastForceOpenSignalRef.current, forceOpenSignal)) return;
        lastForceOpenSignalRef.current = forceOpenSignal;
        // Remote-triggered open:
        // - if this dialog is already open but not fullscreen, promote it to fullscreen
        // - if another dialog is expanded, open this one minimized to avoid stealing focus
        // - fullscreen competitors are handled by synced close signaling and should not force minimize
        // - otherwise open fullscreen as before
        setState((prev) => {
            if (prev === 'expanded' || prev === 'minimized') return 'fullscreen';
            if (prev === 'fullscreen') return prev;
            return hasCompetingExpandedDialog(uniqueId) ? 'minimized' : 'fullscreen';
        });
    }, [forceOpenSignal, uniqueId]);

    useEffect(() => {
        if (forceDemoteFullscreenSignal === null || forceDemoteFullscreenSignal === undefined) {
            lastForceDemoteSignalRef.current = forceDemoteFullscreenSignal;
            return;
        }
        if (Object.is(lastForceDemoteSignalRef.current, forceDemoteFullscreenSignal)) return;
        lastForceDemoteSignalRef.current = forceDemoteFullscreenSignal;
        setState((prev) => (prev === 'fullscreen' ? 'expanded' : prev));
    }, [forceDemoteFullscreenSignal]);

    useEffect(() => {
        if (forceCloseMinimizedSignal === null || forceCloseMinimizedSignal === undefined) {
            lastForceCloseMinimizedSignalRef.current = forceCloseMinimizedSignal;
            return;
        }
        if (Object.is(lastForceCloseMinimizedSignalRef.current, forceCloseMinimizedSignal)) return;
        lastForceCloseMinimizedSignalRef.current = forceCloseMinimizedSignal;
        if (state !== 'minimized') return;
        close();
    }, [forceCloseMinimizedSignal, state, close]);

    useEffect(() => {
        if (forceCloseSignal === null || forceCloseSignal === undefined) {
            lastForceCloseSignalRef.current = forceCloseSignal;
            return;
        }
        if (Object.is(lastForceCloseSignalRef.current, forceCloseSignal)) return;
        lastForceCloseSignalRef.current = forceCloseSignal;
        if (state !== 'fullscreen' && state !== 'minimized') return;
        close();
    }, [forceCloseSignal, state, close]);

    return (
        <MorphingDialogContext.Provider value={contextValue}>
            <MotionConfig transition={transition}>{children}</MotionConfig>
        </MorphingDialogContext.Provider>
    );
}

export type MorphingDialogProps = {
    children: React.ReactNode;
    transition?: Transition;
    defaultState?: MorphingDialogState;
    onStateChange?: (state: MorphingDialogState) => void;
    forceOpenSignal?: string | number | null;
    forceDemoteFullscreenSignal?: string | number | null;
    forceCloseMinimizedSignal?: string | number | null;
    forceCloseSignal?: string | number | null;
};

function MorphingDialog({
    children,
    transition,
    defaultState,
    onStateChange,
    forceOpenSignal,
    forceDemoteFullscreenSignal,
    forceCloseMinimizedSignal,
    forceCloseSignal
}: MorphingDialogProps) {
    return (
        <MorphingDialogProvider
            defaultState={defaultState}
            onStateChange={onStateChange}
            forceOpenSignal={forceOpenSignal}
            forceDemoteFullscreenSignal={forceDemoteFullscreenSignal}
            forceCloseMinimizedSignal={forceCloseMinimizedSignal}
            forceCloseSignal={forceCloseSignal}
        >
            <MotionConfig transition={transition}>{children}</MotionConfig>
        </MorphingDialogProvider>
    );
}

export type MorphingDialogTriggerProps = {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
    triggerRef?: React.RefObject<HTMLButtonElement>;
    /** The trigger's accessible name, such as the card's title. */
    label?: string;
};

function MorphingDialogTrigger({
    children,
    className,
    style,
    triggerRef,
    label
}: MorphingDialogTriggerProps) {
    const {
        state,
        setState,
        uniqueId,
        consumeTriggerCloseGuard,
        triggerRef: contextRef
    } = useMorphingDialog();
    const isOpen = state !== 'closed';
    const ref = triggerRef ?? contextRef;
    const wasOpen = useRef(false);
    useEffect(() => {
        if (
            wasOpen.current &&
            !isOpen &&
            (document.activeElement === document.body ||
                document
                    .getElementById('motion-ui-morphing-dialog-content-' + uniqueId)
                    ?.contains(document.activeElement))
        )
            ref.current?.focus({ preventScroll: true });
        wasOpen.current = isOpen;
    }, [isOpen, ref, uniqueId]);

    const handleClick = useCallback(() => {
        if (consumeTriggerCloseGuard()) {
            return;
        }
        setState((prev) => {
            if (prev === 'closed') return 'expanded';
            if (prev === 'minimized') return 'fullscreen';
            return 'closed';
        });
    }, [consumeTriggerCloseGuard, setState]);

    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setState((prev) => {
                    if (prev === 'closed') return 'expanded';
                    if (prev === 'minimized') return 'fullscreen';
                    return 'closed';
                });
            }
        },
        [setState]
    );

    return (
        <motion.button
            ref={ref}
            layoutId={`dialog-${uniqueId}`}
            className={cn('relative cursor-pointer', className)}
            onClick={handleClick}
            onKeyDown={handleKeyDown}
            style={style}
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-controls={`motion-ui-morphing-dialog-content-${uniqueId}`}
        >
            {children}
        </motion.button>
    );
}

export type MorphingDialogContentProps = {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
    /** The hero image the minimised orb shows, panning slowly (decision 16). */
    minimizedImage?: { src: string; blurhash?: string; sizes?: number[] };
    minimizedLabel?: string;
};

function MorphingDialogContent({
    children,
    className,
    style,
    minimizedImage,
    minimizedLabel
}: MorphingDialogContentProps) {
    const { state, close, fullscreen, minimize, isOpen, uniqueId } = useMorphingDialog();
    const reduceMotion = useReducedMotion();
    const containerRef = useRef<HTMLDivElement>(null!);
    const [firstFocusableElement, setFirstFocusableElement] = useState<HTMLElement | null>(null);
    const [lastFocusableElement, setLastFocusableElement] = useState<HTMLElement | null>(null);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            // Esc closes the details, and only minimises a running presentation (decision 9).
            if (event.key === 'Escape') {
                if (state === 'fullscreen') minimize();
                else if (state === 'expanded') close();
            }
            if (event.key === 'Tab') {
                if (!firstFocusableElement || !lastFocusableElement) return;

                if (event.shiftKey) {
                    if (document.activeElement === firstFocusableElement) {
                        event.preventDefault();
                        lastFocusableElement.focus();
                    }
                } else {
                    if (document.activeElement === lastFocusableElement) {
                        event.preventDefault();
                        firstFocusableElement.focus();
                    }
                }
            }
        };

        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [state, close, minimize, firstFocusableElement, lastFocusableElement]);

    useEffect(() => {
        if (isOpen && state !== 'minimized') {
            document.body.classList.add('overflow-hidden');
            const focusableElements = containerRef.current?.querySelectorAll(
                'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
            );
            if (focusableElements && focusableElements.length > 0) {
                setFirstFocusableElement(focusableElements[0] as HTMLElement);
                setLastFocusableElement(
                    focusableElements[focusableElements.length - 1] as HTMLElement
                );
                (focusableElements[0] as HTMLElement).focus();
            }
        } else {
            document.body.classList.remove('overflow-hidden');
        }
    }, [isOpen, state]);

    useClickOutside(containerRef, () => {
        if (typeof document !== 'undefined') {
            if (document.body.getAttribute('data-takeover-lock') === '1') return;
        }
        if (isOpen && state === 'expanded') close();
    });

    const stateClassName =
        state === 'fullscreen'
            ? '!fixed !inset-4 !z-50 !w-[calc(100vw-2rem)] !h-[calc(100dvh-2rem)] !max-w-none !rounded-2xl'
            : state === 'minimized'
              ? '!fixed !bottom-14 !z-50 !h-36 !w-36 !max-w-36 !rounded-full !border-0 !bg-transparent !shadow-none !overflow-visible'
              : '';

    const ringToken = `Resume ${minimizedLabel ?? 'project'} • `.toUpperCase();
    let minimizedRingText = ringToken;
    while (minimizedRingText.length < 80) {
        minimizedRingText += ringToken;
    }
    const mergedStyle: React.CSSProperties = {
        ...style,
        ...(state === 'minimized' ? { left: 'var(--gallery-minimized-left, 1rem)' } : {})
    };

    const minimizedRingPathId = `dialog-minimized-ring-${uniqueId}`;

    return (
        <motion.div
            ref={containerRef}
            layout
            layoutId={state === 'minimized' ? undefined : `dialog-${uniqueId}`}
            className={cn('overflow-hidden', className, stateClassName)}
            style={mergedStyle}
            id={`motion-ui-morphing-dialog-content-${uniqueId}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`motion-ui-morphing-dialog-title-${uniqueId}`}
            aria-describedby={`motion-ui-morphing-dialog-description-${uniqueId}`}
            onClick={() => {
                if (state === 'minimized') fullscreen();
            }}
        >
            <div
                className={cn(
                    'h-full w-full',
                    state === 'minimized' && 'pointer-events-none opacity-0'
                )}
            >
                {children}
            </div>
            {state === 'minimized' ? (
                <button
                    type="button"
                    aria-label={`Resume ${minimizedLabel ?? 'the presentation'}`}
                    className="absolute inset-0 z-10 flex h-full w-full items-center justify-center rounded-full bg-transparent text-text outline-none focus-visible:outline-2 focus-visible:outline-accent"
                    onClick={(e) => {
                        e.stopPropagation();
                        fullscreen();
                    }}
                >
                    <svg
                        viewBox="0 0 140 140"
                        className="pointer-events-none absolute inset-0 z-[1] h-full w-full animate-spin text-text-2 [animation-duration:18s] motion-reduce:animate-none"
                        aria-hidden="true"
                    >
                        <defs>
                            <path
                                id={minimizedRingPathId}
                                d="M 70,70 m -55,0 a 55,55 0 1,1 110,0 a 55,55 0 1,1 -110,0"
                            />
                        </defs>
                        <text fill="currentColor" fontSize="12" letterSpacing="1.5">
                            <textPath href={`#${minimizedRingPathId}`} startOffset="0%">
                                {minimizedRingText}
                            </textPath>
                        </text>
                    </svg>
                    <div className="relative z-[2] h-24 w-24 overflow-hidden rounded-full ring-1 ring-line-2">
                        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
                            {minimizedImage?.src ? (
                                <motion.div
                                    className="absolute -inset-4"
                                    animate={
                                        reduceMotion ? undefined : { x: [-12, 12], y: [-6, 6] }
                                    }
                                    transition={{
                                        duration: 24,
                                        repeat: Infinity,
                                        repeatType: 'mirror',
                                        ease: 'easeInOut'
                                    }}
                                >
                                    <ProjectImage
                                        src={minimizedImage.src}
                                        blurhash={minimizedImage.blurhash}
                                        sizes={minimizedImage.sizes}
                                        alt=""
                                        className="h-full w-full"
                                    />
                                </motion.div>
                            ) : minimizedImage?.blurhash ? (
                                <Blurhash
                                    hash={minimizedImage.blurhash}
                                    width={256}
                                    height={256}
                                    className="h-full! w-full!"
                                />
                            ) : (
                                <AnimatedBlurPattern
                                    seed={minimizedLabel ?? 'project'}
                                    animate={true}
                                    className="h-full w-full"
                                />
                            )}
                            <div className="absolute inset-0 bg-black/25" />
                        </div>
                        <div className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center">
                            <div className="rounded-full bg-scrim p-2 text-on-stage backdrop-blur-sm">
                                <ArrowsOutSimpleIcon size={18} />
                            </div>
                        </div>
                    </div>
                    <span className="pointer-events-none absolute -bottom-3 left-1/2 z-[3] inline-flex h-6 -translate-x-1/2 items-center rounded-full border border-line bg-raised px-2.5 text-xs font-medium text-text-2">
                        Presenting
                    </span>
                </button>
            ) : null}
        </motion.div>
    );
}

export type MorphingDialogContainerProps = {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
};

function MorphingDialogContainer({ children }: MorphingDialogContainerProps) {
    const { isOpen, state, uniqueId } = useMorphingDialog();
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
        return () => setMounted(false);
    }, []);

    if (!mounted) return null;

    return createPortal(
        <AnimatePresence initial={false} mode="sync">
            {isOpen && (
                <>
                    <motion.div
                        key={`backdrop-${uniqueId}`}
                        data-morphing-dialog-backdrop=""
                        className={cn(
                            'fixed inset-0 h-full w-full bg-scrim backdrop-blur-sm',
                            state === 'minimized' && 'pointer-events-none opacity-0'
                        )}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: state === 'minimized' ? 0 : 1 }}
                        exit={{ opacity: 0 }}
                    />
                    <div
                        className={cn(
                            'fixed inset-0 z-50',
                            state === 'expanded' && 'flex items-center justify-center',
                            state === 'minimized' && 'pointer-events-none'
                        )}
                    >
                        <div className={cn(state === 'minimized' && 'pointer-events-auto')}>
                            {children}
                        </div>
                    </div>
                </>
            )}
        </AnimatePresence>,
        document.body
    );
}

export type MorphingDialogTitleProps = {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
};

function MorphingDialogTitle({ children, className, style }: MorphingDialogTitleProps) {
    const { uniqueId } = useMorphingDialog();

    return (
        <motion.div
            layoutId={`dialog-title-container-${uniqueId}`}
            className={className}
            style={style}
            layout
        >
            {children}
        </motion.div>
    );
}

export type MorphingDialogSubtitleProps = {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
};

function MorphingDialogSubtitle({ children, className, style }: MorphingDialogSubtitleProps) {
    const { uniqueId } = useMorphingDialog();

    return (
        <motion.div
            layoutId={`dialog-subtitle-container-${uniqueId}`}
            className={className}
            style={style}
        >
            {children}
        </motion.div>
    );
}

export type MorphingDialogDescriptionProps = {
    children: React.ReactNode;
    className?: string;
    disableLayoutAnimation?: boolean;
    variants?: {
        initial: Variant;
        animate: Variant;
        exit: Variant;
    };
};

function MorphingDialogDescription({
    children,
    className,
    variants,
    disableLayoutAnimation
}: MorphingDialogDescriptionProps) {
    const { uniqueId } = useMorphingDialog();

    return (
        <motion.div
            key={`dialog-description-${uniqueId}`}
            layoutId={disableLayoutAnimation ? undefined : `dialog-description-content-${uniqueId}`}
            variants={variants}
            className={className}
            initial="initial"
            animate="animate"
            exit="exit"
            id={`dialog-description-${uniqueId}`}
        >
            {children}
        </motion.div>
    );
}

export type MorphingDialogImageProps = {
    src?: string;
    blurhash?: string;
    sizes?: number[];
    images?: Array<{
        src: string;
        blurhash?: string;
        sizes?: number[];
    }>;
    alt: string;
    className?: string;
    state?: 'opened' | 'closed';
    style?: React.CSSProperties;
};

export function RotatingProjectImages({
    images,
    alt
}: {
    images: Array<{
        src: string;
        blurhash?: string;
        sizes?: number[];
    }>;
    alt: string;
}) {
    const [activeIndex, setActiveIndex] = useState(0);

    const buildRandomOrder = useCallback((length: number) => {
        const order = Array.from({ length }, (_, i) => i);
        for (let i = order.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [order[i], order[j]] = [order[j], order[i]];
        }
        return order;
    }, []);

    useEffect(() => {
        if (images.length <= 1) return;

        let timeoutId: number | null = null;
        let cancelled = false;
        let order = buildRandomOrder(images.length);
        let cursor = 0;

        setActiveIndex(order[0] ?? 0);

        const scheduleNext = () => {
            const delayMs = 5000 + Math.floor(Math.random() * 5001);
            timeoutId = window.setTimeout(() => {
                if (cancelled) return;
                cursor += 1;
                if (cursor >= order.length) {
                    order = buildRandomOrder(images.length);
                    cursor = 0;
                }
                setActiveIndex(order[cursor] ?? 0);
                scheduleNext();
            }, delayMs);
        };

        scheduleNext();

        return () => {
            cancelled = true;
            if (timeoutId !== null) window.clearTimeout(timeoutId);
        };
    }, [images, buildRandomOrder]);

    return (
        <div className="relative isolate z-0 h-full w-full overflow-hidden">
            {images.map((image, index) => (
                <div
                    key={`${image.src}:${index}`}
                    className={cn(
                        'absolute inset-0 transition-opacity duration-700',
                        index === activeIndex ? 'opacity-100' : 'pointer-events-none opacity-0'
                    )}
                >
                    <ProjectImage
                        src={image.src}
                        blurhash={image.blurhash}
                        sizes={image.sizes}
                        alt={alt}
                        className="h-full w-full"
                    />
                </div>
            ))}
        </div>
    );
}

function MorphingDialogImage({
    src,
    blurhash,
    sizes,
    images,
    alt,
    className,
    style,
    state = 'opened'
}: MorphingDialogImageProps) {
    const { uniqueId } = useMorphingDialog();

    const normalizedImages =
        images && images.length > 0
            ? images.filter((image) => Boolean(image.src))
            : src
              ? [{ src, blurhash, sizes }]
              : [];

    if (normalizedImages.length === 0)
        return (
            <AnimatedBlurPattern
                key={src}
                seed={alt}
                height={200}
                animate={state === 'closed'}
                className={className}
                style={style}
            />
        );
    return (
        <motion.div
            className={cn('relative isolate z-0 overflow-hidden', className)}
            layoutId={`dialog-img-${uniqueId}`}
            style={style}
        >
            <RotatingProjectImages images={normalizedImages} alt={alt} />
        </motion.div>
    );
}

export type NonMorphingDialogImageProps = MorphingDialogImageProps;

function NonMorphingDialogImage({
    src,
    blurhash,
    sizes,
    images,
    alt,
    className,
    style,
    state = 'opened'
}: NonMorphingDialogImageProps) {
    const normalizedImages =
        images && images.length > 0
            ? images.filter((image) => Boolean(image.src))
            : src
              ? [{ src, blurhash, sizes }]
              : [];

    if (normalizedImages.length === 0) {
        return (
            <AnimatedBlurPattern
                key={src}
                seed={alt}
                height={200}
                animate={state === 'closed'}
                className={className}
                style={style}
            />
        );
    }

    return (
        <div className={cn('relative isolate z-0 overflow-hidden', className)} style={style}>
            <RotatingProjectImages images={normalizedImages} alt={alt} />
        </div>
    );
}

export {
    useMorphingDialog,
    MorphingDialog,
    MorphingDialogTrigger,
    MorphingDialogContainer,
    MorphingDialogContent,
    MorphingDialogTitle,
    MorphingDialogSubtitle,
    MorphingDialogDescription,
    MorphingDialogImage,
    NonMorphingDialogImage
};
