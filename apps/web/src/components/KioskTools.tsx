import { KeyboardIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useLocalStorageToggle } from '@repo/ui/hooks/use-localstorage-toggle';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useIsTouchOnlyDevice, useLastInputType } from '~/lib/inputMode';

/*
 * Kiosk tools: the on-screen keyboard, fullscreen and page refresh. Decision 75 keeps them on the
 * Gallery device only (its device menu, in `components/gallery/GalleryRoomHeader.tsx`), not in the
 * desk's global bar; the sign-in screens keep the keyboard toggle because the Gallery device signs
 * in there.
 */

/** The on-screen keyboard preference: remembered, and turned on by a touch after a mouse. */
export function useOnScreenKeyboard() {
    const isTouchOnly = useIsTouchOnlyDevice();
    const lastInputType = useLastInputType();
    const previousInputTypeRef = useRef(lastInputType);
    const [showKeyboard, toggleKeyboard] = useLocalStorageToggle(
        'virtual-keyboard-display',
        isTouchOnly
    );

    useEffect(() => {
        const previousInputType = previousInputTypeRef.current;
        if (previousInputType === 'mouse' && lastInputType === 'touch' && !showKeyboard) {
            toggleKeyboard();
        }
        previousInputTypeRef.current = lastInputType;
    }, [lastInputType, showKeyboard, toggleKeyboard]);

    return [showKeyboard, toggleKeyboard] as const;
}

/** Shows or hides the on-screen keyboards. */
export function KeyboardToggle({ className }: { className?: string }) {
    const [showKeyboard, toggleKeyboard] = useOnScreenKeyboard();
    return (
        <Button
            variant="ghost"
            className={className}
            aria-pressed={showKeyboard}
            onClick={() => toggleKeyboard()}
        >
            <KeyboardIcon />
            On-screen keyboard
        </Button>
    );
}

/** Whether the page is full screen, and a toggle for it. */
export function useFullscreen() {
    const [isFullscreen, setIsFullscreen] = useState(false);

    useEffect(() => {
        const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
        sync();
        document.addEventListener('fullscreenchange', sync);
        return () => document.removeEventListener('fullscreenchange', sync);
    }, []);

    const toggleFullscreen = useCallback(async () => {
        if (!document.fullscreenElement) {
            await document.documentElement.requestFullscreen?.();
            return;
        }
        await document.exitFullscreen?.();
    }, []);

    return [isFullscreen, toggleFullscreen] as const;
}

export function refreshPage() {
    window.location.reload();
}
