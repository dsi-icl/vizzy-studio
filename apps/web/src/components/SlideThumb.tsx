import { CheckIcon } from '@phosphor-icons/react';
import type { StageLayout } from '@repo/db/schema';
import { Skeleton } from '@repo/ui/components/skeleton';
import { cn } from '@repo/ui/lib/utils';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { SlideProgram } from '~/lib/types';

import { ReadOnlySlide } from './ReadOnlySlide';

/**
 * A slide's thumbnail in the rail, at the wall's own proportion (prototype `VK.slideThumb`): its
 * layers over a still of its background once the row has come into view, a skeleton until then
 * or while its layers are not known. Rows far down a long rail draw nothing until scrolled to
 * (prototype many-slides rail). `picked` marks a slide chosen with Shift or ⌘.
 */
export function SlideThumb({
    layers,
    background,
    layout,
    picked = false,
    className
}: {
    layers?: readonly unknown[];
    background?: SlideProgram;
    layout: StageLayout;
    picked?: boolean;
    className?: string;
}) {
    const box = useRef<HTMLDivElement>(null);
    const [seen, setSeen] = useState(false);
    const [width, setWidth] = useState(0);

    // Drawn from the first time the row shows in the rail's scrolling list, and kept after.
    useEffect(() => {
        const node = box.current;
        if (!node || seen) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                setSeen(true);
                observer.disconnect();
            },
            { root: node.closest('[data-rail-scroll]'), threshold: 0.01 }
        );
        observer.observe(node);
        return () => observer.disconnect();
    }, [seen]);

    useLayoutEffect(() => {
        const node = box.current;
        if (!node) return;
        const measure = () => setWidth(Math.floor(node.clientWidth));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    const drawn = seen && width > 0 && layers !== undefined;
    return (
        <div
            ref={box}
            data-slide-thumb={drawn ? 'drawn' : 'skeleton'}
            className={cn(
                'relative w-full overflow-hidden rounded-[3px] bg-stage outline-1 outline-line-2',
                picked && 'outline-2 outline-offset-1 outline-accent',
                className
            )}
            style={{
                aspectRatio: `${layout.columns * layout.screenWidth} / ${layout.rows * layout.screenHeight}`
            }}
        >
            {drawn ? (
                <ReadOnlySlide
                    layers={layers}
                    background={background}
                    layout={layout}
                    width={width}
                />
            ) : (
                <Skeleton className="absolute inset-0 rounded-none" />
            )}
            {picked && (
                <span
                    aria-hidden
                    className="absolute top-0.5 left-0.5 grid size-4 place-items-center rounded-full bg-accent text-white"
                >
                    <CheckIcon weight="bold" className="size-2.5" />
                </span>
            )}
        </div>
    );
}
