import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { SideRail, SideRailItem, SideRailSubItem } from '@repo/ui/components/side-rail';
import { SkeletonRows } from '@repo/ui/components/skeleton';
import { useSuspenseQuery } from '@tanstack/react-query';
import {
    createFileRoute,
    Outlet,
    redirect,
    useNavigate,
    useRouterState
} from '@tanstack/react-router';
import { Fragment, Suspense, useRef, type ComponentProps } from 'react';

import { ConnectionStatus } from '~/components/library/AdminFeedback';
import { AdminMemory, useAdminScroll } from '~/components/library/AdminMemory';
import { ATTENTION_FAILED, useFacilityAttention } from '~/components/operations/attention';
import { opsGroupsFor, opsLinkFor } from '~/components/operations/nav';
import { $finalizeFirstAdminForCurrentUser } from '~/server/bootstrap.fns';

export const Route = createFileRoute('/admin')({
    beforeLoad: async ({ context, location }) => {
        let user = await context.queryClient.ensureQueryData({
            ...authQueryOptions(),
            revalidateIfStale: true
        });
        if (!user) throw redirect({ to: '/login', search: { redirect: location.href } });
        const promotion = await $finalizeFirstAdminForCurrentUser();
        if (promotion.promoted) {
            await context.queryClient.invalidateQueries({ queryKey: authQueryOptions().queryKey });
            user = await context.queryClient.fetchQuery({
                ...authQueryOptions()
            });
        }
        const groups = opsGroupsFor(user);
        if (!groups.length) throw redirect({ to: '/quarry' });
        if (!opsLinkFor(groups, location.pathname)) throw redirect({ to: groups[0]!.links[0]!.to });
        return { user };
    },
    component: OperationsLayout,
    head: () => ({
        meta: [{ title: 'Operations · Vizzy Studio' }]
    })
});

/** A rail link whose current state the layout decides (a group opens on its first page). */
function RailLink({ to, ...props }: ComponentProps<'a'> & { to: string }) {
    const navigate = useNavigate();
    return (
        <a
            {...props}
            href={to}
            onClick={(event) => {
                props.onClick?.(event);
                if (
                    event.defaultPrevented ||
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                )
                    return;
                event.preventDefault();
                void navigate({ to });
            }}
        />
    );
}

function OperationsLayout() {
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const pathname = useRouterState({
        select: (s) => s.matches.at(-1)?.pathname ?? s.location.pathname
    });
    const search = useRouterState({ select: (s) => s.location.searchStr });
    const groups = opsGroupsFor(user);
    const current = opsLinkFor(groups, pathname);
    const attention = useFacilityAttention();
    const container = useRef<HTMLDivElement>(null);
    useAdminScroll(container, pathname + search);
    return (
        <AdminMemory key={user?.email + ':' + user?.role}>
            <div className="flex h-full min-h-0 max-md:flex-col">
                <SideRail label="Operations">
                    {groups.map((group) => {
                        const open = current?.group.id === group.id;
                        const single = group.links.length === 1;
                        return (
                            <Fragment key={group.id}>
                                <SideRailItem
                                    icon={group.icon}
                                    label={group.label}
                                    attention={
                                        group.id !== 'facility'
                                            ? undefined
                                            : attention.state === 'error'
                                              ? { failed: ATTENTION_FAILED }
                                              : attention.count
                                                ? {
                                                      count: attention.count,
                                                      tone: attention.errors ? 'err' : 'warn'
                                                  }
                                                : undefined
                                    }
                                    aria-current={open && single ? 'page' : undefined}
                                    data-open={open || undefined}
                                    className="data-open:text-text"
                                    render={<RailLink to={group.links[0]!.to} />}
                                />
                                {open && !single
                                    ? group.links.map((link) => (
                                          <SideRailSubItem
                                              key={link.to}
                                              aria-current={
                                                  current?.link.to === link.to ? 'page' : undefined
                                              }
                                              render={<RailLink to={link.to} />}
                                          >
                                              {link.label}
                                          </SideRailSubItem>
                                      ))
                                    : null}
                            </Fragment>
                        );
                    })}
                </SideRail>
                <div
                    ref={container}
                    data-admin-content=""
                    data-scroll-restoration-id={pathname}
                    className="min-h-0 min-w-0 flex-1 overflow-y-auto"
                >
                    <div className="mx-auto flex w-full max-w-[1392px] flex-col gap-6 px-10 pt-8 pb-12 max-lg:px-6 max-sm:px-4">
                        <ConnectionStatus />
                        <Suspense fallback={<SkeletonRows rows={6} />}>
                            <Outlet />
                        </Suspense>
                    </div>
                </div>
            </div>
        </AdminMemory>
    );
}
