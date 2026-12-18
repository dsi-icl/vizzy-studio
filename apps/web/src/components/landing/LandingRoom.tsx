import {
    HandTapIcon,
    MoonIcon,
    PauseIcon,
    PlayIcon,
    SunIcon,
    WaveSineIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useTheme } from '@repo/ui/lib/theme-provider';
import { cn } from '@repo/ui/lib/utils';
import { motion } from 'motion/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Room, type RoomCover } from './room';

export type { RoomCover };

const REDUCED = '(prefers-reduced-motion: reduce)';

/** True when the room should start still: reduced motion, or the `#still` address. */
function subscribeStill(onChange: () => void) {
    const media = window.matchMedia(REDUCED);
    media.addEventListener('change', onChange);
    window.addEventListener('hashchange', onChange);
    return () => {
        media.removeEventListener('change', onChange);
        window.removeEventListener('hashchange', onChange);
    };
}
const readStill = () => window.matchMedia(REDUCED).matches || window.location.hash === '#still';

function subscribeDark(onChange: () => void) {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
}
const readDark = () => document.documentElement.classList.contains('dark');

/**
 * The landing (D00, decision 80): the lit room with the Observatory on its floor, showing release
 * covers and their titles. Drag to orbit and tilt, pinch or wheel to zoom, arrow keys, plus, minus
 * and Home; a tap (or *Touch to open projects*) flies into the room and opens the Gallery.
 * Reduced motion, or `#still`, starts paused on the first cover.
 */
export function LandingRoom({ covers, onOpen }: { covers: RoomCover[]; onOpen: () => void }) {
    const stageRef = useRef<HTMLCanvasElement>(null);
    const modelRef = useRef<HTMLButtonElement>(null);
    const enterRef = useRef<HTMLButtonElement>(null);
    const captionRef = useRef<HTMLParagraphElement>(null);
    const roomRef = useRef<Room | null>(null);
    const onOpenRef = useRef(onOpen);
    const openRef = useRef(false);
    const { setTheme } = useTheme();
    const dark = useSyncExternalStore(subscribeDark, readDark, () => true);
    const still = useSyncExternalStore(subscribeStill, readStill, () => false);
    // Pause and resume are the person's choice; until they choose, motion follows `still`.
    const [paused, setPaused] = useState<boolean | null>(null);
    const play = paused === null ? !still : !paused;
    const [waves, setWaves] = useState(true);
    const [open, setOpen] = useState(false);
    const [wash, setWash] = useState('228,138,88');

    useEffect(() => {
        const stage = stageRef.current;
        if (!stage) return;
        const room = new Room(
            stage,
            { dark: true, play: false, waves: true },
            (title, opacity) => {
                const caption = captionRef.current;
                if (!caption) return;
                if (caption.textContent !== title) caption.textContent = title;
                caption.style.opacity = opacity.toFixed(3);
            },
            setWash
        );
        roomRef.current = room;
        const resize = new ResizeObserver(() => room.invalidate());
        resize.observe(stage);
        return () => {
            resize.disconnect();
            room.destroy();
            roomRef.current = null;
        };
    }, []);

    useEffect(() => {
        onOpenRef.current = onOpen;
    }, [onOpen]);

    useEffect(() => {
        openRef.current = open;
    }, [open]);

    useEffect(() => {
        roomRef.current?.setCovers(covers);
    }, [covers]);

    useEffect(() => {
        roomRef.current?.set({ dark, play, waves });
    }, [dark, play, waves]);

    // Escape during the flight stays in the room.
    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            roomRef.current?.cancelFlight();
            openRef.current = false;
            setOpen(false);
            enterRef.current?.focus({ preventScroll: true });
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open]);

    const visit = () => {
        if (openRef.current) return;
        openRef.current = true;
        setOpen(true);
        const room = roomRef.current;
        if (!room?.fly(() => onOpenRef.current())) onOpenRef.current();
    };

    // Camera gestures on the model: drag to orbit and tilt, pinch to zoom, a tap opens.
    useEffect(() => {
        const model = modelRef.current;
        if (!model) return;
        const touches = new Map<number, [number, number]>();
        let gesture: {
            start: [number, number];
            pose: [number, number, number];
            moved: boolean;
            distance?: number;
            zoom?: number;
        } | null = null;
        let blockClick = false;
        const point = (e: PointerEvent): [number, number] => [e.clientX, e.clientY];
        const distance = () => {
            const [a, b] = [...touches.values()];
            return b ? Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) : 1;
        };
        const room = () => roomRef.current;
        const down = (e: PointerEvent) => {
            if (e.button !== 0 || touches.size > 1) return;
            const r = room();
            if (!r) return;
            model.setPointerCapture(e.pointerId);
            touches.set(e.pointerId, point(e));
            r.hold();
            r.gesturing = true;
            if (touches.size === 1 || !gesture)
                gesture = { start: point(e), pose: r.camera, moved: false };
            else {
                gesture.moved = true;
                gesture.distance = distance();
                gesture.zoom = r.camera[2];
            }
        };
        const move = (e: PointerEvent) => {
            const r = room();
            if (!r || !touches.has(e.pointerId) || !gesture) return;
            touches.set(e.pointerId, point(e));
            const pose = r.camera;
            if (touches.size === 2 && gesture.distance && gesture.zoom) {
                r.setCamera(pose[0], pose[1], (gesture.zoom * distance()) / gesture.distance);
                return;
            }
            const dx = e.clientX - gesture.start[0];
            const dy = e.clientY - gesture.start[1];
            if (!gesture.moved && Math.hypot(dx, dy) < 5) return;
            gesture.moved = true;
            const [a, b, z] = gesture.pose;
            const stage = stageRef.current;
            if (!stage) return;
            r.setCamera(
                a - (dx * 2.55) / stage.clientWidth,
                b + (dy * 1.06) / stage.clientHeight,
                z
            );
        };
        const release = (e: PointerEvent) => {
            const r = room();
            if (!touches.delete(e.pointerId) || !gesture || !r) return;
            if (e.type !== 'pointerup') gesture.moved = true;
            if (touches.size) {
                gesture.start = [...touches.values()][0];
                gesture.pose = r.camera;
                return;
            }
            if (gesture.moved) {
                blockClick = true;
                setTimeout(() => {
                    blockClick = false;
                }, 350);
            }
            gesture = null;
            r.gesturing = false;
            r.hold();
        };
        const click = (e: MouseEvent) => {
            if (!blockClick || !e.detail) visit();
        };
        const wheel = (e: WheelEvent) => {
            const r = room();
            if (!r || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            const [a, b, z] = r.camera;
            r.setCamera(a, b, z * Math.exp(-e.deltaY * 0.00125));
        };
        const key = (e: KeyboardEvent) => {
            const r = room();
            if (!r) return;
            const step = (
                {
                    ArrowLeft: [-0.08, 0, 0],
                    ArrowRight: [0.08, 0, 0],
                    ArrowUp: [0, 0.035, 0],
                    ArrowDown: [0, -0.035, 0],
                    '+': [0, 0, 0.08],
                    '=': [0, 0, 0.08],
                    '-': [0, 0, -0.08]
                } as Record<string, [number, number, number]>
            )[e.key];
            if (!step && e.key !== 'Home') return;
            e.preventDefault();
            if (step) {
                const [a, b, z] = r.camera;
                r.setCamera(a + step[0], b + step[1], z + step[2]);
            } else r.resetCamera();
        };
        model.addEventListener('pointerdown', down);
        model.addEventListener('pointermove', move);
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
            model.addEventListener(name, release);
        model.addEventListener('click', click);
        model.addEventListener('wheel', wheel, { passive: false });
        model.addEventListener('keydown', key);
        return () => {
            model.removeEventListener('pointerdown', down);
            model.removeEventListener('pointermove', move);
            for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
                model.removeEventListener(name, release);
            model.removeEventListener('click', click);
            model.removeEventListener('wheel', wheel);
            model.removeEventListener('keydown', key);
        };
        // visit reads state through refs and setOpen only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const pulsing = play && !open;
    const ring = `color-mix(in srgb, var(--color-text) 45%, rgb(${wash}))`;

    return (
        <div className="relative h-full min-h-[480px] w-full overflow-hidden bg-background select-none">
            <canvas
                ref={stageRef}
                className="absolute inset-0 block size-full"
                // The model button over it describes the room; the caption names the cover.
                aria-hidden
            />
            <button
                ref={modelRef}
                type="button"
                inert={open}
                className="absolute inset-[8%_9%_30%] cursor-grab touch-none rounded-[38%] active:cursor-grabbing max-sm:inset-[12%_2%_34%]"
                aria-label="Open projects. Drag to orbit and tilt, pinch to zoom, or use arrow keys, plus, minus and Home."
            />
            <div className="absolute top-[calc(var(--spacing-bar)+--spacing(3))] right-3 flex items-center gap-px sm:top-[calc(var(--spacing-bar)+--spacing(4))] sm:right-5">
                <Button
                    variant="ghost"
                    size="icon-touch"
                    // On is the resting state; off dims the waves icon and strikes it through.
                    className="rounded-full aria-pressed:bg-transparent aria-pressed:hover:bg-hover"
                    aria-label="Animated background"
                    aria-pressed={waves}
                    onClick={() => setWaves(!waves)}
                >
                    <WaveSineIcon className={cn('size-5', !waves && 'opacity-55')} />
                    {waves ? null : (
                        <span className="absolute h-6 w-px rotate-45 bg-current" aria-hidden />
                    )}
                </Button>
                <Button
                    variant="ghost"
                    size="icon-touch"
                    className="rounded-full"
                    aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
                    onClick={() => setTheme(dark ? 'light' : 'dark')}
                >
                    <SunIcon className="hidden size-5 dark:block" />
                    <MoonIcon className="size-5 dark:hidden" />
                </Button>
                <Button
                    variant="ghost"
                    size="icon-touch"
                    className="rounded-full"
                    aria-label={play ? 'Pause motion' : 'Resume motion'}
                    onClick={() => setPaused(play)}
                >
                    {play ? (
                        <PauseIcon weight="fill" className="size-5" />
                    ) : (
                        <PlayIcon weight="fill" className="size-5" />
                    )}
                </Button>
            </div>
            <div
                className={cn(
                    'pointer-events-none absolute inset-x-0 bottom-[clamp(16px,6dvh,56px)] flex flex-col items-center gap-4 transition-opacity duration-200',
                    open && 'opacity-0'
                )}
            >
                <p
                    ref={captionRef}
                    aria-live="off"
                    className="max-w-[min(84vw,720px)] truncate text-center text-ui text-text-2"
                />
                <div className="relative">
                    {pulsing
                        ? [0, 0.44].map((delay) => (
                              <motion.span
                                  key={delay}
                                  aria-hidden
                                  className="absolute rounded-full border"
                                  style={{ borderColor: ring }}
                                  initial={{ inset: -1, opacity: 0 }}
                                  animate={{
                                      inset: [-1, -1, -32, -32],
                                      opacity: [0, 0.54, 0, 0]
                                  }}
                                  transition={{
                                      duration: 5.5,
                                      times: [0, 0.03, 0.44, 1],
                                      ease: [0.21, 0.6, 0.38, 1],
                                      repeat: Infinity,
                                      delay
                                  }}
                              />
                          ))
                        : null}
                    <button
                        ref={enterRef}
                        type="button"
                        onClick={visit}
                        className="pointer-events-auto relative inline-flex h-touch-primary items-center gap-3 rounded-full border border-text-3 px-6 text-body font-medium whitespace-nowrap text-text transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-97"
                    >
                        <HandTapIcon className="size-5" />
                        Touch to open projects
                    </button>
                </div>
            </div>
        </div>
    );
}
