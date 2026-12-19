import {
    ArrowClockwiseIcon,
    MonitorIcon,
    QrCodeIcon,
    StackIcon,
    TimerIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { DateDisplay } from '@repo/ui/components/date-display';
import { EmptyState } from '@repo/ui/components/feedback';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { Skeleton } from '@repo/ui/components/skeleton';
import { Status } from '@repo/ui/components/status';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useHydrated } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { KIND_ICON, KIND_NAME, ForgetDevice, deviceState } from '~/components/operations/devices';
import { EnrolDevicesDialog } from '~/components/operations/EnrolDevices';
import {
    ShowingError,
    WallMenu,
    shortId,
    wallGeometry,
    wallMode,
    wallName
} from '~/components/operations/walls';
import {
    $adminReloadScreens,
    $adminTimingProbe,
    type $adminDevicesForWall,
    type $adminGetWall
} from '~/server/admin.fns';
import {
    adminDevicesForWallQueryOptions,
    adminWallBindingMetaQueryOptions,
    adminWallQueryOptions,
    adminWallsQueryOptions
} from '~/server/admin.queries';

export const Route = createFileRoute('/admin/walls/$wallId/')({
    loader: async ({ context, params }) => {
        const wall = await context.queryClient.ensureQueryData(
            adminWallQueryOptions(params.wallId)
        );
        void context.queryClient.prefetchQuery(adminDevicesForWallQueryOptions(params.wallId));
        return { wallName: wall?.name || wall?.wallId || 'Wall' };
    },
    head: ({ loaderData }) => ({
        meta: [{ title: `${loaderData?.wallName ?? 'Wall'} · Operations · Vizzy Studio` }]
    }),
    component: WallPage
});

type Device = Awaited<ReturnType<typeof $adminDevicesForWall>>[number];
type WallDetail = Awaited<ReturnType<typeof $adminGetWall>>;

function WallPage() {
    const { wallId } = Route.useParams();
    const { data: wall } = useSuspenseQuery(adminWallQueryOptions(wallId));
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const { data: walls = [] } = useQuery(adminWallsQueryOptions());
    const [enrolling, setEnrolling] = useState(false);
    const geometry = wallGeometry(wall);
    const name = wallName(wall);
    return (
        <>
            <nav aria-label="Walls" className="-mb-2 flex gap-1 overflow-x-auto">
                <Link
                    to="/admin/devices"
                    className="flex h-control shrink-0 items-center gap-2 rounded-ctl px-3 text-text-2 hover:bg-hover hover:text-text"
                >
                    <StackIcon className="size-4" aria-hidden />
                    All devices
                </Link>
                {walls.map((w) => {
                    const g = wallGeometry(w);
                    return (
                        <Link
                            key={w.wallId}
                            to="/admin/walls/$wallId"
                            params={{ wallId: w.wallId }}
                            className="flex h-control shrink-0 items-center gap-2 rounded-ctl px-3 text-text-2 hover:bg-hover hover:text-text aria-[current=page]:bg-press aria-[current=page]:text-text"
                        >
                            {g ? (
                                <WallGlyph wall={g} boxed />
                            ) : (
                                <span className="w-glyph-box-w shrink-0" />
                            )}
                            {wallName(w)}
                        </Link>
                    );
                })}
            </nav>
            <PageHead
                title={name}
                description={
                    <span className="flex flex-wrap gap-x-2">
                        {wall.site ? <span>{wall.site}</span> : null}
                        <span className="font-mono">{wall.wallId}</span>
                        {geometry ? (
                            <span className="font-mono">
                                {geometry.columns} × {geometry.rows} · {geometry.screenWidth} ×{' '}
                                {geometry.screenHeight}
                            </span>
                        ) : null}
                    </span>
                }
                actions={
                    <>
                        <Button variant="outline" onClick={() => setEnrolling(true)}>
                            <QrCodeIcon />
                            Enrol devices
                        </Button>
                        <WallMenu
                            wall={{ ...wall, boundSource: wall.boundSource ?? null }}
                            open={false}
                        />
                    </>
                }
            />
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
                <div className="flex min-w-0 flex-col gap-8">
                    <ScreenMap wall={wall} />
                    <WallFacts wall={wall} />
                    <Diagnostics wall={wall} />
                </div>
                <div className="flex min-w-0 flex-col gap-8">
                    <Devices
                        wallId={wall.wallId}
                        connected={wall.connectedScreens}
                        waiting={wall.screens.waiting}
                        enrol={() => setEnrolling(true)}
                    />
                    {user?.role === 'admin' ? (
                        <section aria-labelledby="h-recent">
                            <SectionHead
                                id="h-recent"
                                title="Recent"
                                aside={
                                    <Link
                                        to="/admin/audit"
                                        search={{ resource: 'wall' }}
                                        className="text-accent-text hover:underline"
                                    >
                                        Activity
                                    </Link>
                                }
                            />
                            <p className="text-text-2">
                                Screen heartbeats and hardware events need the facility connection.
                            </p>
                        </section>
                    ) : null}
                </div>
            </div>
            <EnrolDevicesDialog
                wallId={wall.wallId}
                wallName={name}
                open={enrolling}
                onOpenChange={setEnrolling}
            />
        </>
    );
}

/** The wall's screens at their positions; connected screens bright, the others crossed out. */
function ScreenMap({ wall }: { wall: WallDetail }) {
    const geometry = wallGeometry(wall);
    const reload = useMutation({
        mutationFn: ({ node }: { node?: { c: number; r: number }; n?: number }) =>
            $adminReloadScreens({ data: { wallId: wall.wallId, node } }),
        onSuccess: (sent, { n }) =>
            sent
                ? toast.info(n ? `Reloading screen ${n}` : `Reloading ${sent} screens`, {
                      description: n
                          ? 'Its page reloads and rejoins the slide. The other screens keep showing.'
                          : 'Their pages reload and rejoin the slide.'
                  })
                : toast.warning('No screen answered', {
                      description: 'The screen is not connected to Vizzy.'
                  }),
        onError: (e: Error) => toast.error(e.message || 'Could not reload')
    });
    if (!geometry)
        return (
            <EmptyState
                icon={MonitorIcon}
                title="No screen layout yet"
                body="Connect the wall's screens, or set the layout from the wall menu."
            />
        );
    const online = new Set(wall.connectedScreens.map((s) => `${s.col}:${s.row}`));
    const cells = Array.from({ length: geometry.rows * geometry.columns }, (_, i) => {
        const col = i % geometry.columns;
        const row = Math.floor(i / geometry.columns);
        const on = online.has(`${col}:${row}`);
        const n = row * geometry.columns + col + 1;
        const cell = cn(
            'relative flex size-full items-start p-1 font-mono text-on-stage-2',
            on
                ? 'bg-surround'
                : 'bg-stage bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--surround-line)_6px_7px)]'
        );
        return (
            <li
                key={`${col}:${row}`}
                style={{ aspectRatio: `${geometry.screenWidth} / ${geometry.screenHeight}` }}
            >
                {on ? (
                    <button
                        type="button"
                        className={cn(cell, 'hover:bg-hover focus-visible:z-10')}
                        aria-label={`Reload screen ${n}`}
                        title={`Reload screen ${n}`}
                        disabled={reload.isPending}
                        onClick={() => reload.mutate({ node: { c: col, r: row }, n })}
                    >
                        {n}
                    </button>
                ) : (
                    <span className={cell} role="img" aria-label={`Screen ${n}, not connected`}>
                        {n}
                    </span>
                )}
            </li>
        );
    });
    return (
        <section aria-labelledby="h-screens-map">
            <SectionHead
                id="h-screens-map"
                title="Screens"
                aside={
                    <span className="flex items-center gap-3">
                        {wall.connectedScreens.length} of {geometry.columns * geometry.rows}{' '}
                        connected
                        {wall.presenceComplete ? null : (
                            <span className="text-text-3">
                                · a server has not reported, so some may be missing
                            </span>
                        )}
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={!wall.connectedScreens.length || reload.isPending}
                            onClick={() => reload.mutate({})}
                        >
                            <ArrowClockwiseIcon />
                            Reload all
                        </Button>
                    </span>
                }
            />
            <ul
                className="grid gap-px rounded-stage bg-surround-line p-px"
                style={{
                    gridTemplateColumns: `repeat(${geometry.columns}, minmax(0, 1fr))`,
                    maxWidth: `${Math.round((320 * geometry.columns * geometry.screenWidth) / (geometry.rows * geometry.screenHeight))}px`
                }}
            >
                {cells}
            </ul>
            <p className="mt-2 flex gap-5 text-text-2">
                <span className="flex items-center gap-1.5">
                    <span aria-hidden className="size-3 rounded-[2px] bg-surround" />
                    Connected
                </span>
                <span className="flex items-center gap-1.5">
                    <span
                        aria-hidden
                        className="size-3 rounded-[2px] bg-stage bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--surround-line-2)_3px_4px)]"
                    />
                    Not connected
                </span>
                {wall.connectedScreens.length ? (
                    <span>Pick a connected screen to reload it.</span>
                ) : null}
            </p>
        </section>
    );
}

function WallFacts({ wall }: { wall: WallDetail }) {
    const meta = useQuery({
        ...adminWallBindingMetaQueryOptions({
            boundProjectId: wall.boundProjectId,
            boundCommitId: wall.boundCommitId,
            boundSlideId: wall.boundSlideId
        }),
        enabled: !!wall.boundProjectId
    });
    return (
        <dl className="grid grid-cols-3 gap-6 max-sm:grid-cols-1">
            <div>
                <dt className="text-text-2">Showing</dt>
                <dd>
                    {!wall.boundProjectId ? (
                        'Nothing'
                    ) : meta.data ? (
                        <>
                            <span className="block font-medium">
                                {meta.data.projectName ?? wall.boundProjectId}
                            </span>
                            {meta.data.slideName || wall.boundSlideId ? (
                                <span className="block text-text-2">
                                    Slide {meta.data.slideName ?? wall.boundSlideId}
                                </span>
                            ) : null}
                            {wall.bindingTime ? (
                                <span className="block text-text-2">
                                    Since <DateDisplay value={wall.bindingTime} />
                                </span>
                            ) : null}
                        </>
                    ) : meta.isError ? (
                        <ShowingError retry={meta.refetch} retrying={meta.isFetching} />
                    ) : (
                        <Skeleton className="h-4 w-32" />
                    )}
                </dd>
            </div>
            <div>
                <dt className="text-text-2">Mode</dt>
                <dd>{wallMode(wall)}</dd>
            </div>
            <div>
                <dt className="text-text-2">Drafts</dt>
                <dd>{wall.allowLivePreview ? 'Allowed on this wall' : 'Not allowed'}</dd>
            </div>
        </dl>
    );
}

/** A03/timing: the playback timing overlay on every screen for five minutes. */
function Diagnostics({ wall }: { wall: WallDetail }) {
    const queryClient = useQueryClient();
    // A click on the server-rendered button before hydration would be lost.
    const hydrated = useHydrated();
    const timing = useMutation({
        mutationFn: (enabled: boolean) =>
            $adminTimingProbe({ data: { wallId: wall.wallId, enabled } }),
        onSuccess: (_, enabled) => {
            void queryClient.invalidateQueries({
                queryKey: adminWallQueryOptions(wall.wallId).queryKey
            });
            toast.success(enabled ? 'Timing shows on the wall' : 'Timing overlay stopped');
        },
        onError: (e: Error) => toast.error(e.message)
    });
    return (
        <section aria-labelledby="h-timing" className="flex flex-col gap-3">
            <SectionHead id="h-timing" title="Playback timing" />
            <p className="max-w-160 text-text-2">
                Shows timing and estimated movement traffic on each screen for up to five minutes.
                Every update still arrives. Missing, stale and drift counts compare the simulated
                filtering with the layers shown. Changes take a few seconds.
            </p>
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    variant="outline"
                    disabled={!hydrated || timing.isPending || !wall.timingAvailable}
                    onClick={() => timing.mutate(!wall.timingUntil)}
                >
                    <TimerIcon />
                    {wall.timingUntil ? 'Stop timing overlay' : 'Show timing for 5 minutes'}
                </Button>
                {wall.timingUntil ? (
                    <Status tone="accent">
                        On until <DateDisplay value={wall.timingUntil} />
                    </Status>
                ) : !wall.timingAvailable ? (
                    <span className="text-text-2">Show something on the wall to use this.</span>
                ) : null}
            </div>
        </section>
    );
}

function Devices({
    wallId,
    connected,
    waiting,
    enrol
}: {
    wallId: string;
    connected: { deviceId: string | null }[];
    waiting: number;
    enrol: () => void;
}) {
    const devices = useQuery(adminDevicesForWallQueryOptions(wallId));
    const online = new Set(connected.map((s) => s.deviceId).filter(Boolean));
    const list = (devices.data ?? []) as Device[];
    return (
        <section aria-labelledby="h-devices">
            <SectionHead
                id="h-devices"
                title="Screens and controllers"
                aside={
                    <button
                        type="button"
                        className="text-accent-text hover:underline"
                        onClick={enrol}
                    >
                        Enrol devices
                    </button>
                }
            />
            {waiting ? (
                <p className="mb-2 text-text-2">
                    {waiting} {waiting === 1 ? 'screen is' : 'screens are'} connected but not
                    enrolled. Scan their codes to enrol them.
                </p>
            ) : null}
            {devices.isPending ? (
                <Skeleton className="h-10 w-full" />
            ) : list.length ? (
                <ul className="flex flex-col divide-y divide-line border-y border-line">
                    {list.map((device) => (
                        <DeviceRow
                            key={device.id}
                            device={device}
                            wallId={wallId}
                            connected={online.has(device.id)}
                        />
                    ))}
                </ul>
            ) : (
                <EmptyState
                    icon={QrCodeIcon}
                    title="Nothing enrolled yet"
                    body="Open Vizzy on each screen, then scan the code it shows."
                    action={<Button onClick={enrol}>Enrol devices</Button>}
                />
            )}
        </section>
    );
}

function DeviceRow({
    device,
    wallId,
    connected
}: {
    device: Device;
    wallId: string;
    connected: boolean;
}) {
    const Icon = KIND_ICON[device.kind as keyof typeof KIND_ICON] ?? MonitorIcon;
    return (
        <li className="flex items-center gap-3 py-2">
            <Icon className="size-4 shrink-0 text-text-2" aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">
                    {device.label || KIND_NAME[device.kind as keyof typeof KIND_NAME]}
                </span>
                <span className="truncate font-mono text-text-2" title={device.id}>
                    {shortId(device.id)}
                </span>
            </span>
            <span className="flex flex-col items-end">
                {deviceState(device, device.kind === 'wall' ? connected : null)}
                <span className="text-text-2">
                    <DateDisplay value={device.lastSeenAt} />
                </span>
            </span>
            <ForgetDevice device={device} wallId={wallId} />
        </li>
    );
}
