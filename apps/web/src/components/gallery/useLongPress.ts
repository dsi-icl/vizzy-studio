import { useCallback, useEffect, useRef } from 'react';

/**
 * Pointer handlers that call `onLongPress` after a still press of `ms` milliseconds. Moving more
 * than a few pixels, lifting or leaving cancels it. A plain tap does nothing.
 */
export function useLongPress(onLongPress: () => void, ms = 600) {
    const timer = useRef<number | null>(null);
    const start = useRef<{ x: number; y: number } | null>(null);
    const callback = useRef(onLongPress);
    useEffect(() => {
        callback.current = onLongPress;
    }, [onLongPress]);

    const cancel = useCallback(() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
        start.current = null;
    }, []);
    useEffect(() => cancel, [cancel]);

    return {
        onPointerDown: (event: React.PointerEvent) => {
            if (event.button !== 0) return;
            cancel();
            start.current = { x: event.clientX, y: event.clientY };
            timer.current = window.setTimeout(() => {
                timer.current = null;
                callback.current();
            }, ms);
        },
        onPointerMove: (event: React.PointerEvent) => {
            if (!start.current) return;
            if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 8)
                cancel();
        },
        onPointerUp: cancel,
        onPointerLeave: cancel,
        onPointerCancel: cancel,
        onContextMenu: (event: React.MouseEvent) => {
            // A long press on touch raises the context menu; right-click opens the menu as well.
            event.preventDefault();
            cancel();
            callback.current();
        }
    };
}
