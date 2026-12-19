import { CircleNotchIcon, LockSimpleIcon, MonitorIcon } from '@phosphor-icons/react';
import {
    ControllerActions,
    GALLERY_CONTROLLER_MESSAGE,
    type GalleryControllerAction
} from '@repo/ui/components/controller-actions';
import { cn } from '@repo/ui/lib/utils';
import { useEffect } from 'react';

/** Sends a side-bar action to the Gallery that embeds this controller. */
export function postGalleryControllerAction(action: GalleryControllerAction) {
    window.parent.postMessage({ type: GALLERY_CONTROLLER_MESSAGE, action }, window.location.origin);
}

/** An open popover, menu or dialog: Esc is its own, to close it. */
const OPEN_POPUP = '[data-open]:is([role="dialog"], [role="menu"], [role="listbox"])';

/**
 * In the Gallery, Esc inside the controller minimises the presentation as it does outside it,
 * unless something already took it or it closes an open popover.
 */
export function escapeMinimises(
    event: Pick<KeyboardEvent, 'key' | 'defaultPrevented'>,
    root: Pick<Document, 'querySelector'>
) {
    if (event.key !== 'Escape' || event.defaultPrevented) return false;
    // Popups close on Esc before React renders them closed, so they are still open here.
    return !root.querySelector(OPEN_POPUP);
}

export function useGalleryEscape(active: boolean) {
    useEffect(() => {
        if (!active) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (escapeMinimises(event, document)) postGalleryControllerAction('minimise');
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [active]);
}

/**
 * The controller's one side bar (decision 54): the slides by name, then, inside the Gallery,
 * Minimise and Hold to end. Re-tapping the current slide refreshes it (decision 52).
 * The standalone controller page keeps Minimise's place empty and offers Refresh and Hold to end
 * for its own wall (decision 98).
 */
export function ControllerSideBar({
    slides,
    activeSlideId,
    requestedSlideId,
    pendingSlideId,
    onSelect,
    locked = false,
    gallery,
    standalone,
    orientation = 'vertical'
}: {
    slides: Array<{ id: string; name: string }> | null;
    activeSlideId?: string | null;
    requestedSlideId?: string | null;
    pendingSlideId?: string | null;
    onSelect?: (slideId: string) => void;
    /** Studio holds the wall: the slides follow Studio. */
    locked?: boolean;
    gallery: boolean;
    /** The standalone page's actions on its own wall; absent where it may not act on it. */
    standalone?: { onRefresh: () => void; onEnd?: () => void };
    /** A column beside the wall view, or a strip below it on tablets and phones. */
    orientation?: 'vertical' | 'horizontal';
}) {
    const strip = orientation === 'horizontal';
    return (
        <div className={cn('flex min-h-0 w-full flex-col bg-panel', !strip && 'h-full')}>
            {slides ? (
                <>
                    <div
                        className={cn(
                            'flex h-11 shrink-0 items-center gap-2 px-4 text-ui text-text-2',
                            strip && 'sr-only'
                        )}
                    >
                        <MonitorIcon className="size-4" aria-hidden />
                        <h2 className="flex-1 font-medium">Slides</h2>
                        <span className="tabular-nums">{slides.length}</span>
                    </div>
                    {locked ? (
                        <p className="flex items-center gap-2 px-4 pb-2 text-xs text-text-3">
                            <LockSimpleIcon className="size-3.5" aria-hidden />
                            Studio controls the slides
                        </p>
                    ) : null}
                    <ol
                        className={cn(
                            'min-h-0 px-2 pb-2',
                            strip
                                ? 'flex snap-x gap-2 overflow-x-auto pt-2 [&>li]:w-44 [&>li]:shrink-0 [&>li]:snap-start'
                                : 'flex-1 space-y-1 overflow-y-auto'
                        )}
                    >
                        {slides.map((slide, index) => {
                            const current =
                                activeSlideId === slide.id || requestedSlideId === slide.id;
                            return (
                                <li key={slide.id}>
                                    <button
                                        type="button"
                                        disabled={locked || !onSelect}
                                        aria-current={current ? 'true' : undefined}
                                        onClick={() => onSelect?.(slide.id)}
                                        className={cn(
                                            'flex min-h-touch w-full items-center gap-3 rounded-ctl border border-transparent px-3 text-left text-ui transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default',
                                            current
                                                ? 'border-accent bg-accent-bg text-text'
                                                : 'text-text-2 enabled:hover:bg-hover enabled:hover:text-text',
                                            locked && !current && 'opacity-60'
                                        )}
                                    >
                                        <span className="w-5 shrink-0 text-right text-text-3 tabular-nums">
                                            {index + 1}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate font-medium">
                                            {slide.name}
                                        </span>
                                        {pendingSlideId === slide.id ? (
                                            <CircleNotchIcon className="size-4 shrink-0 animate-spin" />
                                        ) : null}
                                    </button>
                                </li>
                            );
                        })}
                    </ol>
                </>
            ) : (
                <div className="flex-1" />
            )}
            {gallery ? (
                <ControllerActions
                    className="mx-2 mb-2"
                    studioLive={locked}
                    onMinimise={() => postGalleryControllerAction('minimise')}
                    onEnd={() => postGalleryControllerAction('end')}
                />
            ) : standalone ? (
                <ControllerActions
                    className="mx-2 mb-2"
                    studioLive={locked}
                    onRefresh={standalone.onRefresh}
                    onEnd={standalone.onEnd}
                />
            ) : null}
        </div>
    );
}
