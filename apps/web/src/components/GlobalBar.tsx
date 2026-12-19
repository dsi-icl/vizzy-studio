import { SignOutIcon, UserSwitchIcon } from '@phosphor-icons/react';
import { useAuthSuspense } from '@repo/auth/tanstack/hooks';
import { accountRole, builtins } from '@repo/db/permissions';
import { buttonVariants } from '@repo/ui/components/button';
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
import { Skeleton } from '@repo/ui/components/skeleton';
import { cn } from '@repo/ui/lib/utils';
import { Link, useLocation } from '@tanstack/react-router';
import { Suspense, useState } from 'react';

import { useActingAs, useSignOut } from '~/lib/signOut';

import { ThemeChoices, ThemeMenu } from './ThemeMenu';

type User = NonNullable<ReturnType<typeof useAuthSuspense>['user']>;
type Area = 'gallery' | 'studio' | 'operations' | null;

function areaOf(pathname: string): Area {
    if (pathname === '/gallery' || pathname.startsWith('/gallery/')) return 'gallery';
    if (pathname.startsWith('/quarry') || pathname.startsWith('/upload')) return 'studio';
    if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'operations';
    return null;
}

/** Operations is for operators and administrators (decisions 7 and 33). */
function operationsHref(user: User | null) {
    return user?.role === 'admin' || user?.role === 'operator' ? '/admin' : null;
}

/**
 * The global bar (prototype `VK.globalBar`): the logo home, Gallery · Studio · Operations, the
 * theme and the account menu, or Sign in when signed out. 52 px on the panel surface; `clear`
 * (the desk Gallery and the landing) drops the fill and the bottom border so the page shows through,
 * and sits above a page drawn beneath it. The Gallery scrolls inside its own list, never under the
 * bar, so the bar needs no backdrop there.
 */
export function GlobalBar({ variant = 'solid' }: { variant?: 'solid' | 'clear' }) {
    const pathname = useLocation({ select: (location) => location.pathname });
    return (
        <header
            role="banner"
            data-variant={variant}
            className={cn(
                'flex h-bar shrink-0 items-center gap-10 px-6 max-lg:gap-6 max-lg:px-4 max-sm:gap-3',
                variant === 'solid' ? 'border-b border-line bg-panel' : 'relative z-10'
            )}
        >
            <Link
                to="/"
                aria-label="Vizzy Studio, home"
                className="shrink-0 rounded-ctl text-brand"
            >
                <Logo label={null} className="max-sm:hidden" />
                <Logo symbol label={null} className="sm:hidden" />
            </Link>
            <Suspense fallback={<BarFallback />}>
                <BarContent
                    area={areaOf(pathname)}
                    signingIn={pathname === '/login' || pathname === '/bootstrap'}
                />
            </Suspense>
        </header>
    );
}

function BarFallback() {
    return (
        <div className="ml-auto flex items-center gap-2">
            <Skeleton className="size-7 rounded-full" />
        </div>
    );
}

function BarContent({ area, signingIn }: { area: Area; signingIn: boolean }) {
    const { user } = useAuthSuspense();
    const operations = operationsHref(user);
    const here = useLocation({ select: (location) => location.href });
    return (
        <>
            <nav aria-label="Product" className="flex h-full min-w-0">
                <ul className="flex h-full gap-6 max-sm:gap-3.5">
                    <AreaTab to="/gallery" current={area === 'gallery'}>
                        Gallery
                    </AreaTab>
                    <AreaTab to="/quarry" current={area === 'studio'}>
                        Studio
                    </AreaTab>
                    {operations ? (
                        <AreaTab to={operations} current={area === 'operations'}>
                            Operations
                        </AreaTab>
                    ) : null}
                </ul>
            </nav>
            <div className="ml-auto flex items-center gap-2">
                {user ? (
                    <>
                        <ThemeMenu className="max-sm:hidden" />
                        <AccountMenu user={user} />
                    </>
                ) : (
                    <>
                        <ThemeMenu />
                        {signingIn ? null : (
                            <Link
                                to="/login"
                                search={{ redirect: here }}
                                className={buttonVariants({ variant: 'outline' })}
                            >
                                Sign in
                            </Link>
                        )}
                    </>
                )}
            </div>
        </>
    );
}

function AreaTab({
    to,
    current,
    children
}: {
    to: string;
    current: boolean;
    children: React.ReactNode;
}) {
    return (
        <li className="flex h-full">
            <Link
                to={to}
                aria-current={current ? 'page' : undefined}
                className={cn(
                    // The tab is the bar's full height, so its focus ring is drawn inset (::before)
                    // rather than on its edges, where the bar's top and bottom would cut it.
                    'relative inline-flex h-full items-center font-medium whitespace-nowrap text-text-2 transition-colors hover:text-text focus-visible:outline-hidden focus-visible:before:absolute focus-visible:before:-inset-x-1 focus-visible:before:inset-y-3 focus-visible:before:rounded-ctl focus-visible:before:outline-2 focus-visible:before:outline-accent',
                    current &&
                        'text-text after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-t-[2px] after:bg-accent'
                )}
            >
                {children}
            </Link>
        </li>
    );
}

export function initials(name: string) {
    const parts = name
        .replace(/@.*/, '')
        .split(/[\s._-]+/)
        .filter(Boolean);
    return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

/** Account menu: who is signed in, the theme, and Sign out (asks first, decision 74). */
function AccountMenu({ user }: { user: User }) {
    const { actingFor } = useActingAs();
    const { pending, signOut, stopActing } = useSignOut();
    const [confirming, setConfirming] = useState(false);
    const name = user.name?.trim() || user.email;
    const role = builtins[accountRole(user.role)].name;
    const first = name.split(/\s+/)[0];

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <button
                            type="button"
                            aria-label={`Account: ${name}`}
                            className="group/avatar ml-1 grid size-control place-items-center rounded-full"
                        />
                    }
                >
                    <span
                        aria-hidden
                        className="grid size-7 place-items-center rounded-full border border-line-2 bg-hover text-ui font-semibold text-text-2 transition-colors group-hover/avatar:border-line-3 group-aria-expanded/avatar:border-line-3"
                    >
                        {initials(name)}
                    </span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuGroup>
                        <DropdownMenuLabel className="flex flex-col">
                            <span className="truncate font-semibold text-text">{name}</span>
                            {name !== user.email ? (
                                <span className="truncate">{user.email}</span>
                            ) : null}
                            {role ? <span>{role}</span> : null}
                        </DropdownMenuLabel>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <ThemeChoices />
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setConfirming(true)}>
                        {actingFor ? <UserSwitchIcon /> : <SignOutIcon />}
                        {actingFor ? `Stop acting as ${first}` : 'Sign out'}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={actingFor ? `Stop acting as ${first}?` : 'Sign out?'}
                description={
                    actingFor
                        ? 'You return to your own account.'
                        : `You are signed in as ${user.email}.`
                }
                confirmLabel={actingFor ? 'Stop acting' : 'Sign out'}
                pendingLabel={actingFor ? 'Stopping…' : 'Signing out…'}
                pending={pending}
                onConfirm={() =>
                    void (actingFor ? stopActing() : signOut()).then(() => setConfirming(false))
                }
            />
        </>
    );
}
