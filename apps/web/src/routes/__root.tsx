/// <reference types="vite/client" />
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Toaster } from '@repo/ui/components/sonner';
// import { TanStackDevtools } from '@tanstack/react-devtools';
// import { formDevtoolsPlugin } from '@tanstack/react-form-devtools';
// import { ReactQueryDevtoolsPanel } from '@tanstack/react-query-devtools';
// import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools';
import {
    createRootRouteWithContext,
    HeadContent,
    Outlet,
    ScriptOnce,
    Scripts,
    useLocation
} from '@tanstack/react-router';

import extraHead from '~/assets/extraHead.json';
import { AppShell } from '~/components/AppShell';
import { NavigationProgress } from '~/components/NavigationProgress';
import { useInputModeClasses } from '~/lib/inputMode';
import { PreferencesProvider, preferencesQueryOptions, useInitialTheme } from '~/lib/preferences';
import { RootRouteContext } from '~/types';

import appCss from '~/styles.css?url';

export const Route = createRootRouteWithContext<RootRouteContext>()({
    // The signed-in person's preferences (decision 105) draw the first frame: theme and panel sizes.
    // For protected routes with loader data, see /_auth/route.tsx
    beforeLoad: async ({ context }) => {
        try {
            const { queryClient } = context;
            const user = await queryClient.query({ ...authQueryOptions(), staleTime: 'static' });
            if (user)
                await queryClient.query({
                    ...preferencesQueryOptions(user.id),
                    staleTime: 'static'
                });
        } catch {
            // Pages still render with the defaults; protected routes report the auth failure.
        }
    },
    loader: ({ context }) => {
        return {
            origin: context.origin
        };
    },
    head: (ctx) => {
        let { origin } = ctx.loaderData ?? {};
        const extraMeta = origin
            ? [
                  { property: 'og:image', content: `${origin}/og` },
                  { property: 'og:url', content: `${origin}` },
                  { name: 'twitter:image', content: `${origin}/og?o=t` },
                  { name: 'twitter:url', content: `${origin}?o=t` }
              ]
            : [];
        return {
            meta: [
                ...((extraHead ?? {}).meta ?? []),
                {
                    charSet: 'utf-8'
                },
                {
                    name: 'viewport',
                    content: 'width=device-width, initial-scale=1'
                },
                {
                    title: 'Vizzy Studio'
                },
                { property: 'og:title', content: 'Vizzy Studio' },
                { property: 'og:description', content: 'Vizzy Studio' },
                { name: 'twitter:title', content: 'Vizzy Studio' },
                { name: 'twitter:description', content: 'Vizzy Studio' },
                {
                    name: 'description',
                    content: 'Blackboard playground for the Data Observatory at Imperial'
                },
                ...extraMeta
            ],
            links: [...((extraHead ?? {}).links ?? []), { rel: 'stylesheet', href: appCss }]
        };
    },
    component: RootComponent
});

function RootComponent() {
    return (
        <RootDocument>
            <Outlet />
        </RootDocument>
    );
}

function RootDocument({ children }: { readonly children: React.ReactNode }) {
    useInputModeClasses();
    const accountTheme = useInitialTheme();
    // The Gallery device and its controller (`?l=gallery`) sit in a dark room (decision 51) with
    // toasts at the bottom centre.
    const galleryDevice = useLocation({
        select: ({ searchStr }) => new URLSearchParams(searchStr).get('l') === 'gallery'
    });

    return (
        // suppress since we're updating the "dark" class in a custom script below
        <html
            lang="en"
            suppressHydrationWarning
            className="h-full min-h-full min-w-full overflow-hidden bg-bg"
        >
            <head>
                <HeadContent />
            </head>
            <body className="relative block h-full min-h-full min-w-full opacity-100">
                <ScriptOnce>
                    {/* Apply theme early to avoid FOUC */}
                    {`
                    document.documentElement.classList.toggle(
                        'dark',
                        (() => {
                            if (new URLSearchParams(location.search).get('l') === 'gallery') return true;
                            let theme = ${JSON.stringify(accountTheme)};
                            if (!theme) try { theme = localStorage.getItem('vizzy:browser:theme')?.replace(/^v1:/, '') ?? localStorage.getItem('theme') } catch {}
                            return theme === 'dark' || ((!theme || theme === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches) })()
                    );
                    const hasTouch = navigator.maxTouchPoints > 0 || window.matchMedia('(any-pointer: coarse)').matches;
                    const hasHover = window.matchMedia('(any-hover: hover)').matches;
                    const hasCoarsePointer = window.matchMedia('(any-pointer: coarse)').matches;
                    document.documentElement.classList.toggle('input-has-touch', hasTouch);
                    document.documentElement.classList.toggle('input-has-hover', hasHover);
                    document.documentElement.classList.toggle('input-has-coarse-pointer', hasCoarsePointer);
                    document.documentElement.classList.toggle('input-touch-only', hasTouch && !hasHover);
                    document.documentElement.classList.add(hasTouch && !hasHover ? 'last-input-touch' : 'last-input-mouse');
                    const oldError = console.error; console.error = (...args) => {
                        if (args && typeof args[0] === 'string' && args[0].includes('A tree hydrated but some attributes of the server rendered HTML'))
                            return console.debug('Client and server tree have different attributes.');
                        oldError(...args); }
                    `}
                </ScriptOnce>
                <PreferencesProvider>
                    <NavigationProgress />
                    <AppShell>{children}</AppShell>
                    <Toaster position={galleryDevice ? 'bottom-center' : 'bottom-right'} />
                </PreferencesProvider>

                {/* <TanStackDevtools
                    plugins={[
                        {
                            name: 'TanStack Query',
                            render: <ReactQueryDevtoolsPanel />
                        },
                        {
                            name: 'TanStack Router',
                            render: <TanStackRouterDevtoolsPanel />
                        },
                        formDevtoolsPlugin()
                    ]}
                /> */}

                <Scripts />
            </body>
        </html>
    );
}
