import { MonitorIcon } from '@phosphor-icons/react';
import { DateDisplay } from '@repo/ui/components/date-display';
import { EmptyState } from '@repo/ui/components/feedback';
import { PageHead } from '@repo/ui/components/page-head';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect } from 'react';

import { EmptyList } from '~/components/library/AdminFeedback';
import { ForgetDevice, KIND_ICON, KIND_NAME, deviceState } from '~/components/operations/devices';
import { shortId } from '~/components/operations/walls';
import { ResourceTable, useAdminRows } from '~/components/ResourceTable';
import { z } from '~/lib/zod';
import { adminDevicesQueryOptions, adminWallsQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/devices')({
    validateSearch: z.object({ status: z.enum(['pending', 'active', 'revoked']).optional() }),
    loader: ({ context }) =>
        Promise.all([
            context.queryClient.ensureQueryData(adminDevicesQueryOptions()),
            context.queryClient.ensureQueryData(adminWallsQueryOptions())
        ]),
    component: AllDevices,
    head: () => ({ meta: [{ title: 'Screens and controllers · Operations · Vizzy Studio' }] })
});

const STATUS_NAME = { pending: 'Awaiting enrolment', active: 'Enrolled', revoked: 'Revoked' };

function AllDevices() {
    const { status } = Route.useSearch();
    const { data: devices } = useSuspenseQuery(adminDevicesQueryOptions());
    const { data: walls } = useSuspenseQuery(adminWallsQueryOptions());
    const wallNames = new Map(walls.map((w) => [w.wallId, w.name || w.wallId]));
    const { rows, toolbar, reset, set } = useAdminRows(
        devices,
        'Search devices or walls',
        (d) => [d.id, d.label, d.assignedWallId, wallNames.get(d.assignedWallId ?? '')].join(' '),
        [
            {
                title: 'Kind',
                all: 'All kinds',
                options: Object.values(KIND_NAME),
                key: (d) => KIND_NAME[d.kind]
            },
            {
                title: 'Status',
                all: 'Any status',
                options: Object.values(STATUS_NAME),
                key: (d) => STATUS_NAME[d.status]
            }
        ]
    );
    useEffect(() => {
        if (status) set({ Status: STATUS_NAME[status] });
    }, [status]);
    const pending = devices.filter((d) => d.status === 'pending').length;
    return (
        <>
            <PageHead
                title="Screens and controllers"
                description={`${devices.length} ${devices.length === 1 ? 'device' : 'devices'}${pending ? `, ${pending} awaiting enrolment` : ''}. Enrol new ones from their wall.`}
            />
            {devices.length ? (
                <>
                    {toolbar}
                    <ResourceTable
                        data={rows}
                        getId={(d) => d.id}
                        empty={
                            <EmptyList title="No devices match" reset={reset}>
                                Try another name, kind or status.
                            </EmptyList>
                        }
                        columns={[
                            {
                                id: 'device',
                                header: 'Device',
                                cell: ({ row: { original: d } }) => {
                                    const Icon = KIND_ICON[d.kind] ?? MonitorIcon;
                                    return (
                                        <span className="flex items-center gap-2.5">
                                            <Icon
                                                className="size-4 shrink-0 text-text-2"
                                                aria-hidden
                                            />
                                            <span className="flex min-w-0 flex-col">
                                                <span className="font-medium">
                                                    {d.label || KIND_NAME[d.kind]}
                                                </span>
                                                <span
                                                    className="font-mono text-text-2"
                                                    title={d.id}
                                                >
                                                    {shortId(d.id)}
                                                </span>
                                            </span>
                                        </span>
                                    );
                                }
                            },
                            {
                                id: 'kind',
                                header: 'Kind',
                                cell: ({ row }) => KIND_NAME[row.original.kind]
                            },
                            {
                                id: 'status',
                                header: 'Status',
                                cell: ({ row }) => deviceState(row.original, null)
                            },
                            {
                                id: 'wall',
                                header: 'Wall',
                                cell: ({ row: { original: d } }) =>
                                    d.assignedWallId ? (
                                        <Link
                                            to="/admin/walls/$wallId"
                                            params={{ wallId: d.assignedWallId }}
                                            className="hover:underline"
                                        >
                                            {wallNames.get(d.assignedWallId) ?? d.assignedWallId}
                                        </Link>
                                    ) : (
                                        <span className="text-text-2">Not assigned</span>
                                    )
                            },
                            {
                                id: 'seen',
                                header: 'Last seen',
                                cell: ({ row }) => (
                                    <span className="text-text-2">
                                        <DateDisplay value={row.original.lastSeenAt} />
                                    </span>
                                )
                            },
                            {
                                id: 'actions',
                                header: () => <span className="sr-only">Actions</span>,
                                cell: ({ row }) => (
                                    <ForgetDevice
                                        device={row.original}
                                        wallId={row.original.assignedWallId}
                                    />
                                )
                            }
                        ]}
                    />
                </>
            ) : (
                <EmptyState
                    icon={MonitorIcon}
                    title="No devices yet"
                    body="Open Vizzy on a screen, controller or Gallery tablet; it appears here once it connects. Enrol it from its wall."
                />
            )}
        </>
    );
}
