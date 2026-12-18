import { useSuspenseQuery } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';

import { Notice } from '~/components/library/AdminFeedback';
import { adminStatsQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/capacity')({
    loader: ({ context }) => {
        return context.queryClient.ensureQueryData(adminStatsQueryOptions());
    },
    component: AdminStats,
    head: () => ({
        meta: [{ title: 'Stats · Admin · Vizzy Studio' }]
    })
});

function StatCard({ label, value }: { label: string; value: string | number }) {
    return (
        <div className="rounded-lg border border-border bg-muted/20 p-4">
            <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
            <div className="mt-1 text-sm text-muted-foreground">{label}</div>
        </div>
    );
}

function MiniChart({
    title,
    points,
    color,
    unit = ''
}: {
    title: string;
    points: number[];
    color: string;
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
        <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-2 flex items-center justify-between">
                <div className="text-sm font-medium">{title}</div>
                <div className="text-xs text-muted-foreground tabular-nums">
                    {latest.toFixed(1)}
                    {unit}
                </div>
            </div>
            <svg viewBox={`0 0 ${width} ${height}`} className="h-24 w-full overflow-visible">
                <polyline
                    points={path}
                    fill="none"
                    stroke={color}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={0.15}
                />
                <polyline
                    points={path}
                    fill="none"
                    stroke={color}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        </div>
    );
}

function AdminStats() {
    const {
        data: stats,
        dataUpdatedAt,
        isRefetchError,
        refetch
    } = useSuspenseQuery({
        ...adminStatsQueryOptions(),
        refetchInterval: 2000
    });
    const [history, setHistory] = useState<
        Array<{
            ts: number;
            cpuPercent: number;
            rssMb: number;
            incomingPerSec: number;
            outgoingPerSec: number;
            activeVideos: number;
        }>
    >([]);

    if (history.at(-1)?.ts !== dataUpdatedAt) {
        setHistory((prev) => {
            const now = dataUpdatedAt;
            const minuteAgo = now - 60_000;
            const next = [
                ...prev.filter((point) => point.ts >= minuteAgo),
                {
                    ts: now,
                    cpuPercent: stats.system.cpuPercent,
                    rssMb: stats.system.rssMb,
                    incomingPerSec: stats.bus.incomingPerSec,
                    outgoingPerSec: stats.bus.outgoingPerSec,
                    activeVideos: stats.bus.activeVideos
                }
            ];
            return next;
        });
    }

    const uptimeMins = Math.floor(stats.uptime / 60);
    const uptimeHours = Math.floor(uptimeMins / 60);
    const uptimeDisplay =
        uptimeHours > 0 ? `${uptimeHours}h ${uptimeMins % 60}m` : `${uptimeMins}m`;

    const cpuPoints = useMemo(() => history.map((h) => h.cpuPercent), [history]);
    const ramPoints = useMemo(() => history.map((h) => h.rssMb), [history]);
    const inPoints = useMemo(() => history.map((h) => h.incomingPerSec), [history]);
    const outPoints = useMemo(() => history.map((h) => h.outgoingPerSec), [history]);

    return (
        <div className="space-y-6 [&>h2]:font-mono [&>h2]:text-xs [&>h2]:tracking-widest">
            {isRefetchError && (
                <Notice state="delayed" retry={() => void refetch()}>
                    Showing the last successful system sample.
                </Notice>
            )}
            <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="mr-auto text-muted-foreground">
                    Live system metrics · Every 2 seconds
                </span>
                <Link className="hover:underline" to="/admin/processing">
                    Processing ↗
                </Link>
                <Link className="hover:underline" to="/admin/audit">
                    Audit explorer ↗
                </Link>
            </div>
            <h2 className="mb-2 text-sm font-medium tracking-wider text-muted-foreground uppercase">
                Database
            </h2>
            <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="Users" value={stats.db.users} />
                <StatCard label="Projects" value={stats.db.projects} />
                <StatCard label="Commits" value={stats.db.commits} />
                <StatCard label="Assets" value={stats.db.assets} />
            </div>

            <h2 className="mb-2 text-sm font-medium tracking-wider text-muted-foreground uppercase">
                Cluster · wall monitoring
            </h2>
            {stats.cluster ? (
                <div className="space-y-3 rounded-lg border bg-card p-4 text-sm">
                    <p>Gateway readiness · {stats.cluster.readiness}</p>
                    {stats.cluster.stale && (
                        <p role="alert">Discovery is delayed. Last known state shown.</p>
                    )}
                    {stats.cluster.members.map((member) => (
                        <div
                            key={member.boot}
                            className="flex flex-wrap items-center justify-between gap-2"
                        >
                            <span>
                                {member.node}{' '}
                                <code className="text-xs text-muted-foreground">
                                    {member.boot.slice(0, 8)} · {member.build.slice(0, 12)} ·
                                    protocol {member.protocol}
                                </code>
                            </span>
                            <span>
                                {!member.compatible
                                    ? 'Incompatible'
                                    : member.draining
                                      ? 'Draining'
                                      : member.boot === stats.cluster?.boot
                                        ? 'This gateway'
                                        : !member.connected
                                          ? 'Disconnected'
                                          : member.rtt === null
                                            ? 'Connecting'
                                            : `Connected · ${member.rtt} ms`}
                            </span>
                        </div>
                    ))}
                    <div className="overflow-x-auto border-t pt-3">
                        <table className="w-full text-right text-xs whitespace-nowrap tabular-nums">
                            <caption className="pb-2 text-left font-medium">
                                Tile delivery · totals since each gateway started
                            </caption>
                            <thead>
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
                                            className="px-2 py-1 first:text-left"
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
                                        <tr className="border-t" key={member.boot}>
                                            <th className="px-2 py-2 text-left" scope="row">
                                                {member.node} · {member.boot.slice(0, 8)}
                                            </th>
                                            {m ? (
                                                [
                                                    m.screens,
                                                    m.reads,
                                                    m.reads
                                                        ? ((m.hits * 100) / m.reads).toFixed(1) +
                                                          '%'
                                                        : '—',
                                                    m.joined,
                                                    m.peerHits + ' / ' + m.peerAttempts,
                                                    mib(m.peerBytes) + ' / ' + mib(m.servedBytes),
                                                    m.originReads,
                                                    mib(m.originBytes),
                                                    m.originReads
                                                        ? (m.originMs / m.originReads).toFixed(1)
                                                        : '—',
                                                    m.active + ' / ' + m.queued,
                                                    m.peakQueue,
                                                    m.rejected,
                                                    m.originErrors,
                                                    mib(m.used),
                                                    mib(m.rssBytes)
                                                ].map((value, i) => (
                                                    <td className="px-2" key={i}>
                                                        {value}
                                                    </td>
                                                ))
                                            ) : (
                                                <td colSpan={15}>Waiting for sample</td>
                                            )}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {stats.cluster.monitors.map((monitor) => (
                        <div
                            key={monitor.wall}
                            className="flex flex-wrap justify-between gap-2 border-t pt-2"
                        >
                            <span>
                                {monitor.wall} · {monitor.screens} screens
                            </span>
                            <span>
                                Monitor <code>{monitor.owner.slice(0, 8)}</code> · epoch{' '}
                                {monitor.epoch}
                            </span>
                        </div>
                    ))}
                    <p className="text-xs text-muted-foreground">
                        Counts are sampled across connected gateways. Monitor ownership does not
                        control playback.
                    </p>
                </div>
            ) : (
                <p className="text-sm text-muted-foreground">Waiting for cluster discovery…</p>
            )}
            <h2 className="mb-2 text-sm font-medium tracking-wider text-muted-foreground uppercase">
                Live Connections · this gateway
            </h2>
            <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="Editors" value={stats.live.editor} />
                <StatCard label="Wall Nodes" value={stats.live.wall} />
                <StatCard label="Controllers" value={stats.live.controller} />
            </div>

            <h2 className="mb-2 text-sm font-medium tracking-wider text-muted-foreground uppercase">
                System
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <StatCard label="Server Uptime" value={uptimeDisplay} />
                <StatCard label="CPU Usage" value={`${stats.system.cpuPercent.toFixed(1)}%`} />
                <StatCard label="RAM RSS" value={`${stats.system.rssMb.toFixed(0)} MB`} />
                <StatCard label="Heap Used" value={`${stats.system.heapUsedMb.toFixed(0)} MB`} />
                <StatCard label="Active Videos" value={stats.bus.activeVideos} />
            </div>

            <h2 className="mb-2 text-sm font-medium tracking-wider text-muted-foreground uppercase">
                Bus Pressure
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="Incoming / s" value={stats.bus.incomingPerSec.toFixed(1)} />
                <StatCard label="Outgoing / s" value={stats.bus.outgoingPerSec.toFixed(1)} />
                <StatCard label="Dirty Scopes" value={stats.bus.dirtyScopes} />
                <StatCard label="Video Sync Frames" value={stats.bus.videoSyncFrames} />
            </div>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <MiniChart title="CPU (%)" points={cpuPoints} color="#22c55e" unit="%" />
                <MiniChart title="RAM RSS (MB)" points={ramPoints} color="#3b82f6" unit="MB" />
                <MiniChart title="Bus Incoming Rate" points={inPoints} color="#f59e0b" unit="/s" />
                <MiniChart title="Bus Outgoing Rate" points={outPoints} color="#ef4444" unit="/s" />
            </div>
        </div>
    );
}
