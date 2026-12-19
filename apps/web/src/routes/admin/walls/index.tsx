import { ArrowClockwiseIcon, CheckIcon, PlusIcon } from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import { Skeleton } from '@repo/ui/components/skeleton';
import { Severity, Status } from '@repo/ui/components/status';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useHydrated } from '@tanstack/react-router';
import { useState } from 'react';

import { EmptyList } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
import { ATTENTION_FAILED, useFacilityAttention } from '~/components/operations/attention';
import { wallAttention, type AttentionItem } from '~/components/operations/wallAttention';
import {
    AddWallDialog,
    PartialCount,
    ShowingError,
    WallMenu,
    wallGeometry,
    wallMode,
    wallName
} from '~/components/operations/walls';
import { useAdminRows } from '~/components/ResourceTable';
import type { $adminListWalls } from '~/server/admin.fns';
import { adminWallBindingMetaQueryOptions, adminWallsQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/walls/')({
    loader: ({ context }) => context.queryClient.ensureQueryData(adminWallsQueryOptions()),
    component: Facility,
    head: () => ({ meta: [{ title: 'Facility · Operations · Vizzy Studio' }] })
});

type Wall = Awaited<ReturnType<typeof $adminListWalls>>[number];
type State = 'all' | 'attention' | 'presenting' | 'signage' | 'idle';

function stateOf(wall: Wall): Exclude<State, 'all' | 'attention'> {
    if (!wall.boundProjectId) return 'idle';
    return wall.boundSource === 'signage' ? 'signage' : 'presenting';
}
function needsAttention(wall: Wall) {
    return !!wallAttention(wall);
}

function Facility() {
    const { data: walls } = useSuspenseQuery({
        ...adminWallsQueryOptions(),
        refetchInterval: 15000
    });
    const [adding, setAdding] = useState(false);
    // A click on the server-rendered button would be lost before hydration; it opens once live.
    const hydrated = useHydrated();
    const [state, setState] = useAdminState<State>('walls:state', 'all');
    const { rows, toolbar, reset } = useAdminRows(
        walls,
        'Search walls or what they show',
        (w) => [w.name, w.wallId, w.id, w.site, w.boundProjectId].join(' '),
        [
            {
                title: 'Bound or not',
                all: 'Bound or not',
                options: ['Showing a project', 'Showing nothing'],
                key: (w) => (w.boundProjectId ? 'Showing a project' : 'Showing nothing')
            }
        ]
    );
    const counts = {
        all: walls.length,
        attention: walls.filter(needsAttention).length,
        presenting: walls.filter((w) => stateOf(w) === 'presenting').length,
        signage: walls.filter((w) => stateOf(w) === 'signage').length,
        idle: walls.filter((w) => stateOf(w) === 'idle').length
    };
    const shown = rows.filter((w) =>
        state === 'all' ? true : state === 'attention' ? needsAttention(w) : stateOf(w) === state
    );
    const screens = walls.reduce((n, w) => n + w.screens.total, 0);
    const online = walls.reduce((n, w) => n + w.screens.connected, 0);
    const partial = walls.some((w) => !w.screens.complete);
    const sites = new Set(walls.map((w) => w.site).filter(Boolean)).size;
    return (
        <>
            <PageHead
                title="Facility"
                description={
                    walls.length
                        ? `${walls.length} ${walls.length === 1 ? 'wall' : 'walls'}${sites ? ` in ${sites} ${sites === 1 ? 'room' : 'rooms'}` : ''}. ${online}${partial ? '+' : ''} of ${screens} screens connected.`
                        : 'No walls yet.'
                }
                actions={
                    <Button variant="outline" disabled={!hydrated} onClick={() => setAdding(true)}>
                        <PlusIcon />
                        Add wall
                    </Button>
                }
            />
            <AttentionSection />
            {walls.length ? (
                <section aria-label="Walls" className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                        {toolbar}
                        <SegmentedControl
                            disabled={!hydrated}
                            aria-label="Wall state"
                            value={[state]}
                            onValueChange={([next]) => next && setState(next as State)}
                        >
                            {(
                                [
                                    ['all', 'All'],
                                    ['attention', 'Needs attention'],
                                    ['presenting', 'Presenting'],
                                    ['signage', 'Signage'],
                                    ['idle', 'Showing nothing']
                                ] as const
                            ).map(([value, label]) => (
                                <SegmentedControlItem key={value} value={value}>
                                    {label}
                                    <span className="font-mono text-text-2">{counts[value]}</span>
                                </SegmentedControlItem>
                            ))}
                        </SegmentedControl>
                    </div>
                    {shown.length ? (
                        <ul className="flex flex-col divide-y divide-line border-y border-line">
                            {shown.map((wall) => (
                                <WallRow key={wall.id} wall={wall} />
                            ))}
                        </ul>
                    ) : (
                        <EmptyList
                            title="No walls match"
                            reset={() => {
                                setState('all');
                                reset?.();
                            }}
                        >
                            Try another name or state.
                        </EmptyList>
                    )}
                </section>
            ) : (
                <EmptyState
                    title="No walls yet"
                    body="Add a wall, then enrol its screens by scanning the code each one shows."
                    action={
                        <Button disabled={!hydrated} onClick={() => setAdding(true)}>
                            <PlusIcon />
                            Add wall
                        </Button>
                    }
                />
            )}
            <AddWallDialog open={adding} onOpenChange={setAdding} />
        </>
    );
}

function AttentionSection() {
    const attention = useFacilityAttention();
    const { data: user } = useSuspenseQuery(authQueryOptions());
    return (
        <section aria-labelledby="h-attention">
            <SectionHead
                id="h-attention"
                title={
                    <>
                        Needs attention{' '}
                        <span className="font-normal text-text-2">
                            {attention.items.length || ''}
                        </span>
                    </>
                }
                aside={
                    user?.role === 'admin' ? (
                        <Link to="/admin/audit" className="text-accent-text hover:underline">
                            View activity
                        </Link>
                    ) : null
                }
            />
            {attention.state === 'error' ? (
                <ErrorNotice
                    className="mb-3"
                    title={ATTENTION_FAILED}
                    body="Screens that are not connected and devices awaiting enrolment may be missing below."
                    onRetry={attention.retry}
                    retrying={attention.retrying}
                />
            ) : null}
            {attention.state === 'error' && !attention.items.length ? null : (
                <ul className="flex flex-col divide-y divide-line border-y border-line">
                    {attention.items.map((item) => (
                        <AttentionRow
                            key={item.id}
                            item={item}
                            recheck={attention.recheck}
                            rechecking={attention.rechecking}
                        />
                    ))}
                    {attention.state === 'loading' ? (
                        <li className="py-3">
                            <Skeleton className="h-5 w-1/2" />
                        </li>
                    ) : attention.state === 'ready' && !attention.items.length ? (
                        <li className="flex items-center gap-3 py-3">
                            <Status icon={CheckIcon}>All clear</Status>
                            <span className="text-text-2">
                                Every enrolled screen is connected and programmable services are
                                ready.
                            </span>
                        </li>
                    ) : null}
                </ul>
            )}
        </section>
    );
}

function AttentionRow({
    item,
    recheck,
    rechecking
}: {
    item: AttentionItem;
    recheck: () => void;
    rechecking: boolean;
}) {
    return (
        <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
            <Severity level={item.level} className="w-24" />
            <span className="font-semibold">{item.title}</span>
            <span className="min-w-60 flex-1 text-text-2">{item.body}</span>
            {item.recheck ? (
                <Button variant="outline" onClick={recheck} disabled={rechecking}>
                    <ArrowClockwiseIcon className={rechecking ? 'animate-spin' : undefined} />
                    Check again
                </Button>
            ) : item.to ? (
                <Button
                    variant={item.level === 'error' ? 'default' : 'outline'}
                    nativeButton={false}
                    render={<Link {...(item.to as { to: '/admin/walls' })} />}
                >
                    {item.action}
                </Button>
            ) : null}
        </li>
    );
}

function WallRow({ wall }: { wall: Wall }) {
    const geometry = wallGeometry(wall);
    const { total, connected, waiting, complete } = wall.screens;
    const count = (
        <>
            <PartialCount complete={complete}>{connected}</PartialCount> of {total} connected
        </>
    );
    return (
        <li className="relative grid grid-cols-[176px_minmax(0,1fr)_auto] items-start gap-x-6 gap-y-3 py-4 max-md:grid-cols-[minmax(0,1fr)_auto]">
            <Link
                to="/admin/walls/$wallId"
                params={{ wallId: wall.wallId }}
                aria-label={`Open ${wallName(wall)}`}
                className="flex h-20 w-44 items-center justify-center rounded-box bg-panel max-md:hidden"
            >
                {geometry ? (
                    <WallGlyph wall={geometry} boxed className="h-16 w-38" />
                ) : (
                    <span className="text-text-2">No layout</span>
                )}
            </Link>
            <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-baseline gap-x-3">
                    <Link
                        to="/admin/walls/$wallId"
                        params={{ wallId: wall.wallId }}
                        className="text-body font-semibold hover:underline"
                    >
                        {wallName(wall)}
                    </Link>
                    {wall.site ? <span className="text-text-2">{wall.site}</span> : null}
                    <span className="font-mono text-text-2">{wall.wallId}</span>
                    {geometry ? (
                        <span className="rounded-ctl border border-line-2 px-1.5 font-mono text-text-2">
                            {geometry.columns} × {geometry.rows}
                        </span>
                    ) : null}
                </div>
                <dl className="grid grid-cols-4 gap-x-6 gap-y-2 max-lg:grid-cols-2">
                    <Fact label="Showing">
                        {wall.boundProjectId ? <Showing wall={wall} /> : 'Nothing'}
                    </Fact>
                    <Fact label="Mode">{wallMode(wall)}</Fact>
                    <Fact label="Screens">
                        {total ? (
                            connected < total ? (
                                <Status tone={connected || !complete ? 'warn' : 'err'}>
                                    {count}
                                </Status>
                            ) : (
                                count
                            )
                        ) : (
                            <span className="text-text-2">None enrolled</span>
                        )}
                        {waiting ? (
                            <span className="block text-text-2">
                                <PartialCount complete={complete}>{waiting}</PartialCount> waiting
                                to enrol
                            </span>
                        ) : null}
                    </Fact>
                    <Fact label="Drafts">{wall.allowLivePreview ? 'Allowed' : 'Not allowed'}</Fact>
                </dl>
            </div>
            <WallMenu wall={wall} />
        </li>
    );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-text-2">{label}</dt>
            <dd className="min-w-0 break-words">{children}</dd>
        </div>
    );
}

function Showing({ wall }: { wall: Wall }) {
    const { data, isError, isFetching, refetch } = useQuery(
        adminWallBindingMetaQueryOptions({
            boundProjectId: wall.boundProjectId,
            boundCommitId: wall.boundCommitId,
            boundSlideId: wall.boundSlideId
        })
    );
    if (!data && isError) return <ShowingError retry={refetch} retrying={isFetching} />;
    if (!data) return <Skeleton className="h-4 w-32" />;
    return (
        <>
            <span className="block font-medium">{data.projectName ?? wall.boundProjectId}</span>
            {data.slideName || wall.boundSlideId ? (
                <span className="block text-text-2">
                    Slide {data.slideName ?? wall.boundSlideId}
                </span>
            ) : null}
        </>
    );
}
