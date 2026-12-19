import {
    ArrowClockwiseIcon,
    ArrowsCounterClockwiseIcon,
    ArrowsInIcon,
    ArrowsOutSimpleIcon,
    InfoIcon,
    KeyboardIcon,
    SignInIcon,
    SignOutIcon,
    UserIcon
} from '@phosphor-icons/react';
import { useAuth } from '@repo/auth/tanstack/hooks';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { Logo } from '@repo/ui/components/logo';
import { Switch } from '@repo/ui/components/switch';
import { WallGlyph, type WallGeometry } from '@repo/ui/components/wall-glyph';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { initials } from '~/components/GlobalBar';
import { refreshPage, useFullscreen, useOnScreenKeyboard } from '~/components/KioskTools';
import { GalleryEngine } from '~/lib/galleryEngine';
import { useGalleryStore } from '~/lib/galleryStore';
import { signInPath } from '~/lib/returnTo';
import { useSignOut } from '~/lib/signOut';

import { useLongPress } from './useLongPress';

/**
 * The Gallery's room header (decision 81): the logo, the wall's name and, when someone is signed
 * in, their avatar. Long-pressing the wall name opens the device menu with the kiosk tools
 * (decision 75), *Refresh screens* for this Gallery's own wall (decision 94), About this screen,
 * and sign-in or sign-out (which asks first, decision 74).
 */
export function GalleryRoomHeader({
    wallName,
    layout,
    onAbout
}: {
    wallName: string | null;
    layout: WallGeometry | null;
    onAbout: () => void;
}) {
    const { user } = useAuth();
    const navigate = useNavigate();
    const here = useLocation({ select: (location) => location.href });
    const isEnrolledDevice = useGalleryStore((s) => s.isEnrolledDevice);
    const wallId = useGalleryStore((s) => s.wallId);
    // The server reloads only the wall this Gallery is bound to; a wall-less Gallery has none.
    const mayRefresh = Boolean(wallId) && (isEnrolledDevice || user?.role === 'admin');
    const refreshScreens = () => {
        if (!wallId) return;
        try {
            GalleryEngine.getInstance().refreshScreens(wallId);
            toast.message('Refreshing the screens of ' + (wallName ?? 'this wall'));
        } catch {
            toast.error('Could not refresh the screens');
        }
    };
    const [menuOpen, setMenuOpen] = useState(false);
    const [confirmingSignOut, setConfirmingSignOut] = useState(false);
    const [isFullscreen, toggleFullscreen] = useFullscreen();
    const [showKeyboard, toggleKeyboard] = useOnScreenKeyboard();
    const { pending, signOut } = useSignOut();
    const longPress = useLongPress(() => setMenuOpen(true));
    const name = user ? user.name?.trim() || user.email : null;

    return (
        <header className="flex h-bar-room shrink-0 items-center gap-4 px-gutter">
            <Logo className="h-6 max-sm:hidden" />
            <Logo symbol className="h-6 sm:hidden" />
            <span aria-hidden className="h-5 w-px bg-line-2" />
            <DropdownMenu
                open={menuOpen}
                onOpenChange={(next, details) => {
                    // A tap on the wall name does nothing; the menu opens on a long press.
                    if (next && details.reason === 'trigger-press') return;
                    setMenuOpen(next);
                }}
            >
                <DropdownMenuTrigger
                    render={
                        <button
                            type="button"
                            aria-label={`${wallName ?? 'This wall'}. Press and hold for the device menu`}
                            className="flex h-touch min-w-0 touch-none items-center gap-3 rounded-ctl px-2 text-body font-medium text-text select-none [-webkit-touch-callout:none]"
                            onKeyDown={(event) => {
                                // A tap does nothing, but Enter and Space open it from the keyboard.
                                if (
                                    event.key === 'Enter' ||
                                    event.key === ' ' ||
                                    event.key === 'ContextMenu' ||
                                    (event.shiftKey && event.key === 'F10')
                                ) {
                                    event.preventDefault();
                                    setMenuOpen(true);
                                }
                            }}
                            {...longPress}
                        />
                    }
                >
                    {layout ? <WallGlyph wall={layout} size={5} /> : null}
                    <span className="truncate">{wallName ?? 'Gallery'}</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-80">
                    <DropdownMenuGroup>
                        <DropdownMenuLabel className="flex items-center gap-3 py-2">
                            <span className="grid size-9 shrink-0 place-items-center rounded-full border border-line-2 bg-hover text-ui font-semibold text-text-2">
                                {name ? initials(name) : <UserIcon className="size-4" />}
                            </span>
                            <span className="flex min-w-0 flex-col">
                                <span className="truncate font-semibold text-text">
                                    {name ?? 'Not signed in'}
                                </span>
                                <span className="truncate">
                                    {user && name !== user.email
                                        ? user.email
                                        : isEnrolledDevice
                                          ? 'This Gallery is enrolled'
                                          : 'This Gallery is not enrolled'}
                                </span>
                            </span>
                        </DropdownMenuLabel>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="h-touch" onClick={() => void toggleFullscreen()}>
                        {isFullscreen ? <ArrowsInIcon /> : <ArrowsOutSimpleIcon />}
                        {isFullscreen ? 'Exit full screen' : 'Full screen'}
                    </DropdownMenuItem>
                    <DropdownMenuItem className="h-touch" onClick={refreshPage}>
                        <ArrowClockwiseIcon />
                        Refresh page
                    </DropdownMenuItem>
                    {mayRefresh ? (
                        <DropdownMenuItem className="h-touch" onClick={refreshScreens}>
                            <ArrowsCounterClockwiseIcon />
                            <span className="flex flex-1 flex-col">
                                <span>Refresh screens</span>
                                <span className="text-xs text-text-3">
                                    Reloads every screen of {wallName ?? 'this wall'}
                                </span>
                            </span>
                        </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                        className="h-touch"
                        closeOnClick={false}
                        onClick={() => toggleKeyboard()}
                    >
                        <KeyboardIcon />
                        <span className="flex flex-1 flex-col">
                            <span>On-screen keyboard</span>
                            <span className="text-xs text-text-3">Turns on with touch</span>
                        </span>
                        <Switch
                            checked={showKeyboard}
                            tabIndex={-1}
                            aria-hidden
                            className="pointer-events-none"
                        />
                    </DropdownMenuItem>
                    <DropdownMenuItem className="h-touch" onClick={onAbout}>
                        <InfoIcon />
                        About this screen
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {user ? (
                        <DropdownMenuItem
                            className="h-touch"
                            onClick={() => setConfirmingSignOut(true)}
                        >
                            <SignOutIcon />
                            Sign out
                        </DropdownMenuItem>
                    ) : (
                        <DropdownMenuItem
                            className="h-touch"
                            // Back to this very screen, wall and all, once signed in.
                            onClick={() => void navigate({ href: signInPath(here) })}
                        >
                            <SignInIcon />
                            Sign in
                        </DropdownMenuItem>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
            <span className="flex-1" />
            {user && name ? (
                <span
                    role="img"
                    aria-label={`Signed in as ${name}`}
                    className="grid size-touch place-items-center"
                >
                    <span className="grid size-9 place-items-center rounded-full border border-line-2 bg-hover text-ui font-semibold text-text-2">
                        {initials(name)}
                    </span>
                </span>
            ) : null}
            {user ? (
                <ConfirmDialog
                    open={confirmingSignOut}
                    onOpenChange={setConfirmingSignOut}
                    title="Sign out?"
                    description={`You are signed in as ${user.email}.${isEnrolledDevice ? ' This Gallery stays enrolled.' : ''}`}
                    confirmLabel="Sign out"
                    pendingLabel="Signing out…"
                    pending={pending}
                    onConfirm={() => void signOut().then(() => setConfirmingSignOut(false))}
                />
            ) : null}
        </header>
    );
}
