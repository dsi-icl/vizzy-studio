import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';

import { returnTo } from '~/lib/returnTo';

export const Route = createFileRoute('/_guest')({
    beforeLoad: async ({ context, location }) => {
        const REDIRECT_URL = returnTo((location.search as { redirect?: unknown }).redirect);
        const pathname = location.pathname.replace(/\/+$/, '') || '/';
        const isPhotosPage = pathname === '/photos';
        if (isPhotosPage) {
            return {
                redirectUrl: REDIRECT_URL
            };
        }

        const user = await context.queryClient.ensureQueryData({
            ...authQueryOptions(),
            revalidateIfStale: true
        });
        if (user) {
            throw redirect({ href: REDIRECT_URL });
        }

        return {
            redirectUrl: REDIRECT_URL
        };
    },
    component: RouteComponent,
    head: () => ({
        meta: [{ title: 'Sign In · Vizzy Studio' }]
    })
});

function RouteComponent() {
    return (
        <div className="flex min-h-full flex-col items-center justify-center p-6 md:p-16">
            <div className="w-full max-w-sm">
                <Outlet />
            </div>
        </div>
    );
}
