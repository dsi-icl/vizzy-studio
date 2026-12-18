import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/**
 * Loading placeholder (prototype `.skel`): a quiet block with a slow shimmer, still under reduced
 * motion. Size it with classes (`h-3 w-2/5`), or use `SkeletonLines` and `SkeletonRows` for the
 * common shapes. Pair a loading region with `aria-busy` and a visually hidden label.
 */
function Skeleton({ className, ...props }: React.ComponentProps<'span'>) {
    return (
        <span
            data-slot="skeleton"
            aria-hidden
            className={cn(
                'relative block overflow-hidden rounded-[4px] bg-skeleton after:absolute after:inset-0 after:-translate-x-full after:animate-[skeleton-shimmer_1.4s_infinite] after:bg-linear-to-r after:from-transparent after:via-skeleton-hi after:to-transparent motion-reduce:after:hidden',
                className
            )}
            {...props}
        />
    );
}

/** Text lines; the last one is short. */
function SkeletonLines({ lines = 3, className }: { lines?: number; className?: string }) {
    return (
        <span data-slot="skeleton-lines" className={cn('flex flex-col', className)}>
            {Array.from({ length: lines }, (_, i) => (
                <Skeleton key={i} className={cn('my-1.5 h-3', i === lines - 1 && 'w-2/5')} />
            ))}
        </span>
    );
}

/** List rows (prototype `.skel-row`): 52 px, divided by lines. */
function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
    return (
        <span data-slot="skeleton-rows" className={cn('flex flex-col', className)}>
            {Array.from({ length: rows }, (_, i) => (
                <span key={i} className="flex min-h-13 items-center gap-4 border-t border-line">
                    <Skeleton className="size-7 rounded-full" />
                    <Skeleton className="h-3 w-1/3" />
                    <Skeleton className="ml-auto h-3 w-20" />
                </span>
            ))}
        </span>
    );
}

export { Skeleton, SkeletonLines, SkeletonRows };
