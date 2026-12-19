import { WarningCircleIcon } from '@phosphor-icons/react';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { Status } from '@repo/ui/components/status';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';

import { Notice } from '~/components/library/AdminFeedback';
import { programHealthQueryOptions } from '~/components/operations/attention';
import { Metric } from '~/components/operations/parts';
import { adminStatsQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/capacity')({
    loader: ({ context }) => context.queryClient.ensureQueryData(adminStatsQueryOptions()),
    component: Capacity,
    head: () => ({ meta: [{ title: 'Capacity · Operations · Vizzy Studio' }] })
});

function Tiles({ children, columns }: { children: React.ReactNode; columns: string }) {
    return (
        <div
            className={
                'grid grid-cols-2 overflow-hidden rounded-box border border-line sm:divide-x sm:divide-line [&>*]:border-line max-sm:[&>*]:border-b ' +
                columns
            }
        >
            {children}
        </div>
    );
}

function MiniChart({
    title,
    points,
    unit = ''
}: {
    title: string;
    points: number[];
    unit?: string;
}) {
    const width = 360;
    const height = 120;
    const max = Math.max(1, ...points);
    const path = points
        .map((v, i) => {
            const x = (i / Math.max(1, points.length - 1)) * width;
            const y = height - (v / max) * height;
            return `${x},${y}`;
        })
        .join(' ');
    const latest = points[points.length - 1] ?? 0;
    return (
        <figure className="flex flex-col gap-2 rounded-box border border-line p-4">
            <figcaption className="flex items-center justify-between text-ui">
                <span className="font-medium">{title}</span>
                <span className="font-mono text-text-2 tabular-nums">
                    {latest.toFixed(1)}
                    {unit}
                </span>
            </figcaption>
            <svg
                viewBox={`0 0 ${width} ${height}`}
                className="h-24 w-full overflow-visible text-text-2"
                role="img"
                aria-label={`${title}, last 60 seconds`}
            >
                <polyline
                    points={path}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                />
            </svg>
        </figure>
    );
}

function Capacity() {
    const {
        data: stats,
        dataUpdatedAt,
        isRefetchError,
        refetch
    } = useSuspenseQuery({ ...adminStatsQueryOptions(), refetchInterval: 2000 });
    const health = useQuery(programHealthQueryOptions());
    const [history, setHistory] = useState<
        Array<{
            ts: number;
            cpuPercent: number;
            rssMb: number;
            incomingPerSec: number;
            outgoingPerSec: number;
        }>
    >([]);
    if (history.at(-1)?.ts !== dataUpdatedAt) {
        setHistory((prev) => [
            ...prev.filter((point) => point.ts >= dataUpdatedAt - 60_000),
            {
                ts: dataUpdatedAt,
                cpuPercent: stats.system.cpuPercent,
                rssMb: stats.system.rssMb,
                incomingPerSec: stats.bus.incomingPerSec,
                outgoingPerSec: stats.bus.outgoingPerSec
            }
        ]);
    }
    const uptimeMins = Math.floor(stats.uptime / 60);
    const uptimeHours = Math.floor(uptimeMins / 60);
    const uptime =
        uptimeHours > 0 ? `${uptimeHours} h ${uptimeMins % 60} min` : `${uptimeMins} min`;
    const series = useMemo(
        () => ({
            cpu: history.map((h) => h.cpuPercent),
            ram: history.map((h) => h.rssMb),
            in: history.map((h) => h.incomingPerSec),
            out: history.map((h) => h.outgoingPerSec)
        }),
        [history]
    );
    const h = health.data;
    return (
        <>
            <PageHead title="Capacity" />
            {isRefetchError && (
                <Notice state="delayed" retry={() => void refetch()}>
                    Showing the last successful sample.
                </Notice>
            )}
            <section aria-labelledby="cap-programs" className="flex flex-col gap-2">
                <SectionHead id="cap-programs" title="Programmable services" />
                {health.isError || h?.state === 'unavailable' ? (
                    <Status tone="err" icon={WarningCircleIcon}>
                        {health.isError
                            ? 'Cannot verify programmable services'
                            : 'Preview compiler unavailable · ' + h?.mode}
                    </Status>
                ) : (
                    <p className="text-body text-text-2">
                        {h
                            ? `${h.mode} · ${h.state} · ${h.free} free ${h.free === 1 ? 'slot' : 'slots'}`
                            : 'Checking…'}
                    </p>
                )}
                {!!h?.stopped.length && (
                    <ul
                        aria-label="Stopped server code"
                        className="flex flex-col divide-y divide-line rounded-box border border-line"
                    >
                        {h.stopped.map((p) => (
                            <li
                                key={(p.projectId ?? p.name) + (p.preview ? ':preview' : '')}
                                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                            >
                                <span className="min-w-0">
                                    {p.projectId ? (
                                        <Link
                                            to="/quarry/projects/$projectId/run"
                                            params={{ projectId: p.projectId }}
                                            className="font-medium underline-offset-2 hover:underline"
                                        >
                                            {p.name}
                                        </Link>
                                    ) : (
                                        <span className="font-medium">{p.name}</span>
                                    )}
                                    {p.preview && <span className="text-text-2"> · preview</span>}
                                    <span className="block text-ui text-text-2">
                                        {p.reason[0]!.toUpperCase() + p.reason.slice(1)}. Resumes
                                        once the container engine answers.
                                    </span>
                                </span>
                                <Status tone="err" icon={WarningCircleIcon}>
                                    Stopped since{' '}
                                    {new Date(p.since).toLocaleTimeString([], {
                                        hour: '2-digit',
                                        minute: '2-digit'
                                    })}
                                </Status>
                            </li>
                        ))}
                    </ul>
                )}
                {h?.cannotStart && (
                    <p className="text-ui text-text-2">
                        The container engine answers but cannot start guests:{' '}
                        {h.cannotStart.failedProbes} failed probe{' '}
                        {h.cannotStart.failedProbes === 1 ? 'start' : 'starts'}. Each next probe
                        waits longer.
                    </p>
                )}
                {!!h?.stranded && (
                    <p className="text-ui text-text-2">
                        {h.stranded} unstarted {h.stranded === 1 ? 'guest' : 'guests'} waiting for
                        removal when the engine answers.
                    </p>
                )}
            </section>
            <section aria-labelledby="cap-db" className="flex flex-col gap-2">
                <SectionHead id="cap-db" title="Stored" />
                <Tiles columns="sm:grid-cols-4">
                    <Metric title="People" value={stats.db.users} />
                    <Metric title="Projects" value={stats.db.projects} />
                    <Metric title="Versions" value={stats.db.commits} />
                    <Metric title="Media files" value={stats.db.assets} />
                </Tiles>
            </section>
            <section aria-labelledby="cap-live" className="flex flex-col gap-2">
                <SectionHead id="cap-live" title="Connected to this gateway" />
                <Tiles columns="sm:grid-cols-3">
                    <Metric title="Editors" value={stats.live.editor} />
                    <Metric title="Wall screens" value={stats.live.wall} />
                    <Metric title="Controllers" value={stats.live.controller} />
                </Tiles>
            </section>
            <section aria-labelledby="cap-system" className="flex flex-col gap-2">
                <SectionHead id="cap-system" title="This server" />
                <Tiles columns="sm:grid-cols-5">
                    <Metric title="Up for" value={uptime} />
                    <Metric title="Processor" value={`${stats.system.cpuPercent.toFixed(1)}%`} />
                    <Metric title="Memory" value={`${stats.system.rssMb.toFixed(0)} MB`} />
                    <Metric title="Heap" value={`${stats.system.heapUsedMb.toFixed(0)} MB`} />
                    <Metric title="Videos playing" value={stats.bus.activeVideos} />
                </Tiles>
                <Tiles columns="sm:grid-cols-4">
                    <Metric title="Messages in / s" value={stats.bus.incomingPerSec.toFixed(1)} />
                    <Metric title="Messages out / s" value={stats.bus.outgoingPerSec.toFixed(1)} />
                    <Metric title="Changes waiting" value={stats.bus.dirtyScopes} />
                    <Metric title="Sync frames" value={stats.bus.videoSyncFrames} />
                </Tiles>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    <MiniChart title="Processor" points={series.cpu} unit="%" />
                    <MiniChart title="Memory" points={series.ram} unit=" MB" />
                    <MiniChart title="Messages in" points={series.in} unit="/s" />
                    <MiniChart title="Messages out" points={series.out} unit="/s" />
                </div>
            </section>
            <section aria-labelledby="cap-cluster" className="flex flex-col gap-3">
                <SectionHead id="cap-cluster" title="Gateways and tile delivery" />
                {stats.cluster ? (
                    <>
                        <p className="text-body">
                            Readiness:{' '}
                            <span className="font-medium">{stats.cluster.readiness}</span>
                        </p>
                        {stats.cluster.stale && (
                            <Status tone="warn" icon={WarningCircleIcon} role="alert">
                                Discovery is delayed. Showing the last known state.
                            </Status>
                        )}
                        <ul className="flex flex-col divide-y divide-line rounded-box border border-line">
                            {stats.cluster.members.map((member) => {
                                const state = !member.compatible
                                    ? 'Incompatible'
                                    : member.draining
                                      ? 'Draining'
                                      : member.boot === stats.cluster?.boot
                                        ? 'This gateway'
                                        : !member.connected
                                          ? 'Disconnected'
                                          : member.rtt === null
                                            ? 'Connecting'
                                            : `Connected · ${member.rtt} ms`;
                                const bad =
                                    !member.compatible ||
                                    (!member.connected && member.boot !== stats.cluster?.boot);
                                return (
                                    <li
                                        key={member.boot}
                                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                                    >
                                        <span className="min-w-0">
                                            <span className="font-medium">{member.node}</span>{' '}
                                            <code className="font-mono text-ui text-text-2">
                                                {member.boot.slice(0, 8)} ·{' '}
                                                {member.build.slice(0, 12)} · protocol{' '}
                                                {member.protocol}
                                            </code>
                                        </span>
                                        <Status
                                            tone={
                                                bad
                                                    ? member.compatible
                                                        ? 'warn'
                                                        : 'err'
                                                    : 'neutral'
                                            }
                                            icon={bad ? WarningCircleIcon : undefined}
                                        >
                                            {state}
                                        </Status>
                                    </li>
                                );
                            })}
                        </ul>
                        <div className="overflow-x-auto rounded-box border border-line">
                            <table className="w-full text-right text-ui whitespace-nowrap tabular-nums">
                                <caption className="px-4 pt-3 pb-2 text-left text-text-2">
                                    Totals since each gateway started
                                </caption>
                                <thead className="text-text-2">
                                    <tr>
                                        {[
                                            'Gateway',
                                            'Screens',
                                            'Reads',
                                            'Local hits',
                                            'Joined',
                                            'Peer hits / attempts',
                                            'Peer MiB in / out',
                                            'Origin reads',
                                            'Origin MiB',
                                            'Avg origin ms',
                                            'Active / queued',
                                            'Peak queue',
                                            'Rejected',
                                            'Origin errors',
                                            'Cache MiB',
                                            'RSS MiB'
                                        ].map((label) => (
                                            <th
                                                className="px-3 py-2 font-medium first:text-left"
                                                scope="col"
                                                key={label}
                                            >
                                                {label}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {stats.cluster.members.map((member) => {
                                        const m = member.metrics;
                                        const mib = (n: number) => (n / 1048576).toFixed(1);
                                        return (
                                            <tr className="border-t border-line" key={member.boot}>
                                                <th
                                                    className="px-3 py-2 text-left font-medium"
                                                    scope="row"
                                                >
                                                    {member.node} · {member.boot.slice(0, 8)}
                                                </th>
                                                {m ? (
                                                    [
                                                        m.screens,
                                                        m.reads,
                                                        m.reads
                                                            ? ((m.hits * 100) / m.reads).toFixed(
                                                                  1
                                                              ) + '%'
                                                            : '—',
                                                        m.joined,
                                                        m.peerHits + ' / ' + m.peerAttempts,
                                                        mib(m.peerBytes) +
                                                            ' / ' +
                                                            mib(m.servedBytes),
                                                        m.originReads,
                                                        mib(m.originBytes),
                                                        m.originReads
                                                            ? (m.originMs / m.originReads).toFixed(
                                                                  1
                                                              )
                                                            : '—',
                                                        m.active + ' / ' + m.queued,
                                                        m.peakQueue,
                                                        m.rejected,
                                                        m.originErrors,
                                                        mib(m.used),
                                                        mib(m.rssBytes)
                                                    ].map((value, i) => (
                                                        <td className="px-3 py-2 font-mono" key={i}>
                                                            {value}
                                                        </td>
                                                    ))
                                                ) : (
                                                    <td
                                                        colSpan={15}
                                                        className="px-3 py-2 text-left text-text-2"
                                                    >
                                                        Waiting for a sample
                                                    </td>
                                                )}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        {stats.cluster.monitors.length > 0 && (
                            <ul className="flex flex-col gap-1 text-ui text-text-2">
                                {stats.cluster.monitors.map((monitor) => (
                                    <li
                                        key={monitor.wall}
                                        className="flex flex-wrap justify-between gap-2"
                                    >
                                        <span>
                                            {monitor.wall} · {monitor.screens} screens
                                        </span>
                                        <span>
                                            Monitored by{' '}
                                            <code className="font-mono">
                                                {monitor.owner.slice(0, 8)}
                                            </code>{' '}
                                            · epoch {monitor.epoch}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <p className="text-ui text-text-3">
                            Counts are sampled across connected gateways. Which gateway monitors a
                            wall does not affect playback.
                        </p>
                    </>
                ) : (
                    <p className="text-body text-text-2">Waiting for gateway discovery…</p>
                )}
            </section>
        </>
    );
}
