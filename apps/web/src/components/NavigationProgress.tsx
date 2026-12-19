import { useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';

/**
 * A thin bar along the top edge while the next page loads, so a click answers at once even when
 * the previous page stays on screen. It waits a moment first, so quick changes do not flash it.
 */
export function NavigationProgress() {
    const pending = useRouterState({
        select: (s) =>
            s.isLoading ||
            s.status === 'pending' ||
            (!!s.resolvedLocation && s.location.href !== s.resolvedLocation.href)
    });
    const [shown, setShown] = useState(false);
    useEffect(() => {
        if (!pending) {
            setShown(false);
            return;
        }
        const timer = setTimeout(() => setShown(true), 150);
        return () => clearTimeout(timer);
    }, [pending]);
    if (!shown) return null;
    return (
        <div
            role="progressbar"
            aria-label="Loading page"
            className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 overflow-hidden"
        >
            <div className="h-full w-1/4 animate-[navigation-progress_1.1s_ease-in-out_infinite] bg-accent motion-reduce:w-full motion-reduce:animate-none" />
        </div>
    );
}
