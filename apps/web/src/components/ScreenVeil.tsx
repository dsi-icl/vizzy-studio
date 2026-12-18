/**
 * One full-screen black veil above every page, owned by the application frame so it survives a
 * route change (decision 80: the landing fades to black, then the Gallery fades in from it).
 * A page covers the screen with `screenVeil.cover`, driving the opacity from its own animation
 * frame, then hands the navigation to `passThroughBlack`, which lifts the veil once the next page
 * has painted. The veil is set directly on the element, so it never re-renders React.
 */

let veil: HTMLDivElement | null = null;

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export const screenVeil = {
    /** Sets how black the screen is, 0–1, at once. */
    cover(opacity: number) {
        if (!veil) return;
        veil.style.transition = 'none';
        veil.style.opacity = String(opacity);
        veil.style.visibility = opacity > 0 ? 'visible' : 'hidden';
    },
    /** Fades the black away over `ms`, revealing the page beneath. */
    lift(ms: number) {
        if (!veil) return;
        const node = veil;
        node.style.transition = `opacity ${ms}ms ease-out, visibility 0s linear ${ms}ms`;
        node.style.opacity = '0';
        node.style.visibility = 'hidden';
    }
};

/** Runs a navigation while the screen is black, then fades the new page in over `revealMs`. */
export async function passThroughBlack(go: () => Promise<unknown>, revealMs: number) {
    try {
        await go();
        // Two frames: the new page commits, then paints, before the black lifts.
        await nextFrame();
        await nextFrame();
    } finally {
        screenVeil.lift(revealMs);
    }
}

export function ScreenVeil() {
    return (
        <div
            ref={(node) => {
                veil = node;
                return () => {
                    if (veil === node) veil = null;
                };
            }}
            aria-hidden
            className="pointer-events-none fixed inset-0 z-[10001] bg-black"
            style={{ opacity: 0, visibility: 'hidden' }}
        />
    );
}
