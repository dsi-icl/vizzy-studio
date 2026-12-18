import {
    ArrowClockwiseIcon,
    ArrowsInIcon,
    ArrowsOutSimpleIcon,
    KeyboardIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useLocalStorageToggle } from '@repo/ui/hooks/use-localstorage-toggle';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useIsTouchOnlyDevice, useLastInputType } from '~/lib/inputMode';

/*
 * Kiosk tools: the on-screen keyboard, fullscreen and page refresh. Decision 75 keeps them on the
 * Gallery device only (its device menu), not in the desk's global bar; the sign-in screens keep
 * the keyboard toggle because the Gallery device signs in there.
 */

/** Shows or hides the on-screen keyboards; remembered, and turned on by a touch after a mouse. */
export function KeyboardToggle({ className }: { className?: string }) {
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

export function FullscreenToggle({ className }: { className?: string }) {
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

    return (
        <Button variant="ghost" className={className} onClick={() => void toggleFullscreen()}>
            {isFullscreen ? <ArrowsInIcon /> : <ArrowsOutSimpleIcon />}
            {isFullscreen ? 'Exit full screen' : 'Full screen'}
        </Button>
    );
}

export function RefreshPageButton({ className }: { className?: string }) {
    return (
        <Button variant="ghost" className={className} onClick={() => window.location.reload()}>
            <ArrowClockwiseIcon />
            Refresh page
        </Button>
    );
}
