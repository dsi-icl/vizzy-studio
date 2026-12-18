import { useAuth } from '@repo/auth/tanstack/hooks';
import { PaneOwnerProvider } from '@repo/ui/components/resizable';
import { cn } from '@repo/ui/lib/utils';
import { useLocation } from '@tanstack/react-router';

import { ActingBanner } from './ActingBanner';
import { Footer } from './Footer';
import { GlobalBar } from './GlobalBar';
import { ScreenVeil } from './ScreenVeil';

/**
 * The application frame: the acting banner (every screen but the wall, decision 46), the global
 * bar and the footer (desk pages only), with the page filling the space between them. A page fills
 * it with `h-full` and scrolls inside itself, or grows and lets the frame scroll.
 *
 * The desk Gallery and the landing get the clear bar (no fill or border, decision 80). The landing
 * draws its dark room under the bar too, so the page slides up beneath it, and the bar takes the
 * dark tokens there in both themes so it stays legible over the room. The screen veil sits above
 * everything and survives route changes, for the landing's fade to black into the Gallery. The wall (`/wall`) has no
 * chrome; `?l=gallery` and `?l=wall` mount the Gallery device and the wall view, which keep only
 * the acting banner.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
    const location = useLocation({
        select: ({ pathname, searchStr }) => ({ pathname, searchStr })
    });
    const { user } = useAuth();
    const wall = location.pathname.startsWith('/wall');
    const mount = new URLSearchParams(location.searchStr).get('l');
    const desk = !wall && mount !== 'gallery' && mount !== 'wall';
    const gallery = location.pathname === '/gallery' || location.pathname.startsWith('/gallery/');
    const landing = location.pathname === '/';

    return (
        <PaneOwnerProvider owner={user?.id}>
            <div className="flex h-full min-h-0 flex-col">
                {wall ? null : <ActingBanner />}
                {desk ? (
                    <div className={cn('contents', landing && 'dark text-text')}>
                        <GlobalBar variant={gallery || landing ? 'clear' : 'solid'} />
                    </div>
                ) : null}
                <div
                    data-slot="app-content"
                    className={cn(
                        'relative min-h-0 flex-1 overflow-auto',
                        desk && landing && '-mt-bar'
                    )}
                >
                    {children}
                </div>
                {desk ? <Footer /> : null}
            </div>
            <ScreenVeil />
        </PaneOwnerProvider>
    );
}
