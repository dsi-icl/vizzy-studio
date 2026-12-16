import { ShieldCheckIcon } from '@phosphor-icons/react';
import {
    ActivityIcon,
    SquaresFourIcon,
    CpuIcon,
    CastleTurretIcon,
    ChartBarIcon,
    GearIcon,
    FolderIcon,
    ImageIcon,
    MonitorIcon,
    UsersIcon,
    PanoramaIcon,
    SlideshowIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { hasPermission, type Account, type Permission } from '@repo/db/permissions';
import { Tabs, TabsList, TabsTrigger } from '@repo/ui/components/tabs';
import { useSuspenseQuery } from '@tanstack/react-query';
import {
    createFileRoute,
    Outlet,
    redirect,
    useRouterState,
    useNavigate
} from '@tanstack/react-router';
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react';

import { SkeletonRows, ConnectionStatus } from '~/components/library/AdminFeedback';
import { AdminMemory, useAdminScroll } from '~/components/library/AdminMemory';
import { SubHeaderSlotOutlet, SubHeaderSlotProvider } from '~/lib/subHeaderSlot';
import { $finalizeFirstAdminForCurrentUser } from '~/server/bootstrap.fns';

export const Route = createFileRoute('/admin')({
    beforeLoad: async ({ context, location }) => {
        let user = await context.queryClient.ensureQueryData({
            ...authQueryOptions(),
            revalidateIfStale: true
        });
        if (!user) throw redirect({ to: '/login' });
        const promotion = await $finalizeFirstAdminForCurrentUser();
        if (promotion.promoted) {
            await context.queryClient.invalidateQueries({ queryKey: authQueryOptions().queryKey });
            user = await context.queryClient.fetchQuery({
                ...authQueryOptions()
            });
        }
        const available = tabsFor(user);
        if (!available.length) throw redirect({ to: '/quarry' });
        const pathname = location.pathname.replace(/\/+$/, '') || '/admin';
        if (
            !available.some(
                (tab) =>
                    tab.to === pathname ||
                    (tab.to !== '/admin' && pathname.startsWith(tab.to + '/'))
            )
        )
            throw redirect({ to: user?.role === 'operator' ? '/admin/users' : available[0].to });
        return { user };
    },
    component: AdminLayout,
    head: () => ({
        meta: [{ title: 'Admin · Vizzy Studio' }]
    })
});

const ADMIN_NAV = [
    { to: '/admin', label: 'Overview', icon: SquaresFourIcon },
    { to: '/admin/users', label: 'Users', icon: UsersIcon },
    { to: '/admin/roles', label: 'Roles', icon: ShieldCheckIcon },
    { to: '/admin/projects', label: 'Projects', icon: FolderIcon },
    { to: '/admin/processing', label: 'Processing', icon: CpuIcon },
    { to: '/admin/signage', label: 'Signage', icon: SlideshowIcon },
    { to: '/admin/audits', label: 'Audits', icon: ActivityIcon },
    { to: '/admin/walls', label: 'Walls', icon: PanoramaIcon },
    { to: '/admin/devices', label: 'Devices', icon: MonitorIcon },
    { to: '/admin/assets', label: 'Public Assets', icon: ImageIcon },
    { to: '/admin/config', label: 'Config', icon: GearIcon },
    { to: '/admin/stats', label: 'Stats', icon: ChartBarIcon }
] as const;

const OPERATOR_NAV = ADMIN_NAV.filter(
    (tab) =>
        tab.to === '/admin' ||
        tab.to === '/admin/processing' ||
        tab.to === '/admin/users' ||
        tab.to === '/admin/projects' ||
        tab.to === '/admin/signage' ||
        tab.to === '/admin/assets'
);

const tabPermissions: Partial<Record<string, Permission>> = {
    '/admin/processing': 'processing.view',
    '/admin/signage': 'signage.manage',
    '/admin/walls': 'walls.manage',
    '/admin/devices': 'devices.manage',
    '/admin/stats': 'cluster.view',
    '/admin/audits': 'audit.view',
    '/admin/assets': 'media.public'
};
function tabsFor(user: Account | null | undefined) {
    return ADMIN_NAV.filter((tab) => {
        if (
            user?.role === 'admin' ||
            (user?.role === 'operator' && OPERATOR_NAV.some((t) => t.to === tab.to))
        )
            return true;
        const grant = tabPermissions[tab.to];
        return grant && hasPermission(user, grant);
    });
}
const pages = {
    roles: ['Roles', 'Define permissions and assign additional roles.'],
    '': ['Overview', 'Review project health, storage and recent bulk changes.'],
    processing: ['Processing', 'Track background work, worker availability and search coverage.'],
    users: ['Users', 'Manage roles, publishing and signage access.'],
    projects: ['Project library', 'Organise presentations and manage access.'],
    signage: ['Digital Signage', 'Build timed slide loops and assign them to presentation walls.'],
    audits: ['Audit Explorer', 'Review activity across projects and resources.'],
    walls: ['Walls', 'Manage presentation walls, layouts and connected screens.'],
    devices: ['Devices', 'Review registered devices and their wall assignments.'],
    assets: ['Public Media Library', 'These assets are available in every project.'],
    config: ['Configuration', 'Manage installation settings and test email delivery.'],
    stats: ['Statistics', 'Monitor live connections, server usage and activity.']
} as const;

function AdminLayout() {
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const pathname = useRouterState({
        select: (s) => s.matches.at(-1)?.pathname ?? s.location.pathname
    });
    const navigate = useNavigate();
    const staff = user?.role === 'admin' || user?.role === 'operator';
    const nav = tabsFor(user);
    useEffect(() => {
        if (
            !nav.some(
                (t) => t.to === pathname || (t.to !== '/admin' && pathname.startsWith(t.to + '/'))
            )
        )
            void navigate({ to: nav[0]?.to ?? '/quarry' });
    }, [pathname, user, navigate]);
    const current =
        nav.find(
            (t) => pathname === t.to || (t.to !== '/admin' && pathname.startsWith(t.to + '/'))
        ) ??
        nav[0] ??
        ADMIN_NAV[0];
    const [title, description] = pages[current.to.slice('/admin/'.length) as keyof typeof pages];
    const container = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const active = container.current?.parentElement?.querySelector(
            '[role=tab][aria-selected=true]'
        );
        active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [pathname]);
    useAdminScroll(container, pathname + useRouterState({ select: (s) => s.location.searchStr }));
    return (
        <AdminMemory key={user?.email + ':' + user?.role}>
            <SubHeaderSlotProvider>
                <div className="flex h-full min-w-0 flex-col overflow-hidden pt-14 pb-14 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-ring">
                    <div
                        className={
                            staff
                                ? 'mx-auto w-full max-w-[1392px] shrink-0 px-4 pt-4 sm:px-6'
                                : 'mx-auto w-full max-w-6xl shrink-0 px-6 pt-4'
                        }
                    >
                        <div
                            className={
                                staff
                                    ? 'mb-2 flex items-center gap-3'
                                    : 'mb-6 flex items-center gap-3'
                            }
                        >
                            <CastleTurretIcon size={18} />
                            <h2 className="text-xl font-semibold">Administration</h2>
                        </div>
                        <Tabs
                            value={current.to}
                            onValueChange={(value) => {
                                const tab = nav.find((t) => t.to === value);
                                if (tab) void navigate({ to: tab.to });
                            }}
                            className="scrollbar-none overflow-x-auto border-b px-0.5 pb-1"
                        >
                            <TabsList
                                variant="line"
                                aria-label="Administration"
                                className={staff ? 'w-full min-w-max' : ''}
                            >
                                {nav.map(({ to, label, icon: Icon }) => (
                                    <TabsTrigger key={to} value={to}>
                                        <span className="flex items-center gap-1.5">
                                            <Icon size={14} />
                                            {label}
                                        </span>
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </Tabs>
                        {staff ? (
                            <div className="flex min-h-20 flex-wrap items-center justify-between gap-3 border-b border-dashed py-3">
                                <div>
                                    <h1
                                        className="text-xl font-semibold tracking-tight"
                                        aria-live="polite"
                                    >
                                        {title}
                                    </h1>
                                    <p className="mt-1 hidden text-[13px] text-muted-foreground sm:block">
                                        {description}
                                    </p>
                                </div>
                                <SubHeaderSlotOutlet />
                            </div>
                        ) : (
                            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
                        )}
                    </div>
                    <div
                        ref={container}
                        data-admin-content=""
                        data-scroll-restoration-id={pathname}
                        className={
                            staff
                                ? 'mx-auto min-h-0 w-full max-w-[1392px] flex-1 scrollbar-none overflow-y-auto px-4 py-5 sm:px-6'
                                : 'mx-auto min-h-0 w-full max-w-6xl flex-1 overflow-y-auto px-6 py-8'
                        }
                    >
                        <ConnectionStatus />
                        <Suspense fallback={<SkeletonRows />}>
                            <Outlet />
                        </Suspense>
                    </div>
                </div>
            </SubHeaderSlotProvider>
        </AdminMemory>
    );
}
