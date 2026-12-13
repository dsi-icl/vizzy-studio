import { MonitorIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { Label } from '@repo/ui/components/label';
import { Toggle } from '@repo/ui/components/toggle';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { Suspense } from 'react';
import { toast } from 'sonner';

import { useAdminRows } from '~/components/ResourceTable';
import {
    $adminCreateWall,
    $adminUnbindWall,
    $adminUpdateWallAllowLivePreview
} from '~/server/admin.fns';
import { adminWallBindingMetaQueryOptions, adminWallsQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/walls/')({
    loader: ({ context }) => {
        return context.queryClient.ensureQueryData(adminWallsQueryOptions());
    },
    component: AdminWalls,
    head: () => ({
        meta: [{ title: 'Walls · Admin · Vizzy Studio' }]
    })
});

function AdminWalls() {
    const { data: walls } = useSuspenseQuery(adminWallsQueryOptions());
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const createWallMutation = useMutation({
        mutationFn: async (wallId: string) =>
            $adminCreateWall({
                data: {
                    wallId,
                    name: null
                }
            }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: adminWallsQueryOptions().queryKey });
            toast.success('Wall created');
        },
        onError: (e: any) => toast.error(e.message ?? 'Failed to create wall')
    });

    const allowLivePreviewMutation = useMutation({
        mutationFn: ({ wallId, allowLivePreview }: { wallId: string; allowLivePreview: boolean }) =>
            $adminUpdateWallAllowLivePreview({ data: { wallId, allowLivePreview } }),
        onSuccess: (allowLivePreview) => {
            queryClient.invalidateQueries({ queryKey: adminWallsQueryOptions().queryKey });
            queryClient.invalidateQueries({ queryKey: ['walls'] });
            toast.success(allowLivePreview ? 'Live preview enabled' : 'Live preview disabled');
        },
        onError: (e: any) => toast.error(e.message ?? 'Failed to update live preview access')
    });

    const form = useForm({
        defaultValues: { wallId: '' },
        onSubmit: async ({ value }) => {
            const wallId = value.wallId.trim();
            if (!wallId) return;
            await createWallMutation.mutateAsync(wallId);
            form.setFieldValue('wallId', '');
        }
    });

    const unbindMutation = useMutation({
        mutationFn: async (wallId: string) => $adminUnbindWall({ data: { wallId } }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: adminWallsQueryOptions().queryKey });
            toast.success('Wall unbound');
        },
        onError: (e: any) => toast.error(e.message ?? 'Failed to unbind wall')
    });

    const filteredRows = useAdminRows(
        walls,
        'Search walls',
        (w) => [w.name, w.wallId, w.id, w.boundProjectId].join(' '),
        [
            {
                title: 'bindings',
                options: ['Bound', 'Unbound'],
                key: (w) => (w.boundProjectId ? 'Bound' : 'Unbound')
            }
        ]
    );
    return (
        <div className="space-y-6">
            <div>
                <div className="mt-3 grid gap-2 md:grid-cols-[1fr_auto]">
                    <form.Field name="wallId">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor={field.name}>Wall Slug</Label>
                                <Input
                                    id={field.name}
                                    placeholder="Wall Slug"
                                    value={field.state.value}
                                    onChange={(e) => field.handleChange(e.target.value)}
                                />
                            </div>
                        )}
                    </form.Field>
                    <form.Subscribe selector={(state) => state.values.wallId}>
                        {(wallId) => (
                            <Button
                                disabled={
                                    createWallMutation.isPending || wallId.trim().length === 0
                                }
                                onClick={() => form.handleSubmit()}
                            >
                                Add Wall
                            </Button>
                        )}
                    </form.Subscribe>
                </div>
            </div>
            {filteredRows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                    {walls.length
                        ? 'No matching walls. Clear your filters to see all walls.'
                        : 'No walls registered. Create a wall to start assigning screens.'}
                </div>
            ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                        <thead className="bg-muted/50 text-muted-foreground">
                            <tr>
                                <th className="px-4 py-3 text-left font-medium">ID</th>
                                <th className="px-4 py-3 text-left font-medium">Slug</th>
                                <th className="px-4 py-3 text-left font-medium">Name</th>
                                <th className="px-4 py-3 text-left font-medium">Assigned Nodes</th>
                                <th className="px-4 py-3 text-left font-medium">Intended Nodes</th>
                                <th className="px-4 py-3 text-left font-medium">Live Preview</th>
                                <th className="px-4 py-3 text-left font-medium">Bound Project</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {filteredRows.map((wall) => {
                                const assignedConnectedNodes = wall.assignedConnectedNodes ?? 0;
                                const assignedScreenCount = wall.assignedScreenCount ?? 0;
                                const intendedConnectedNodes = wall.intendedConnectedNodes ?? 0;
                                return (
                                    <tr
                                        key={wall.id}
                                        className="cursor-pointer hover:bg-muted/30"
                                        onClick={() =>
                                            navigate({
                                                to: '/admin/walls/$wallId',
                                                params: { wallId: wall.wallId }
                                            })
                                        }
                                    >
                                        <td className="px-4 py-3 font-mono text-xs">
                                            <Link
                                                to="/admin/walls/$wallId"
                                                params={{ wallId: wall.wallId }}
                                                className="underline-offset-2 hover:underline"
                                            >
                                                {wall.id}
                                            </Link>
                                        </td>
                                        <td className="px-4 py-3 font-mono text-xs">
                                            {wall.wallId}
                                        </td>
                                        <td className="px-4 py-3">{wall.name ?? '—'}</td>
                                        <td className="px-4 py-3">
                                            <span className="flex items-center gap-1.5">
                                                <MonitorIcon
                                                    size={14}
                                                    weight={
                                                        assignedConnectedNodes > 0
                                                            ? 'fill'
                                                            : 'regular'
                                                    }
                                                    className={
                                                        assignedConnectedNodes > 0
                                                            ? 'text-green-500'
                                                            : 'text-muted-foreground'
                                                    }
                                                />
                                                {assignedConnectedNodes} of {assignedScreenCount}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3">
                                            <span className="flex items-center gap-1.5">
                                                <MonitorIcon
                                                    size={14}
                                                    weight={
                                                        intendedConnectedNodes > 0
                                                            ? 'fill'
                                                            : 'regular'
                                                    }
                                                    className={
                                                        intendedConnectedNodes > 0
                                                            ? 'text-amber-500'
                                                            : 'text-muted-foreground'
                                                    }
                                                />
                                                {intendedConnectedNodes}
                                            </span>
                                        </td>
                                        <td
                                            className="px-4 py-3"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <Toggle
                                                size="sm"
                                                variant="outline"
                                                aria-label={`Allow live preview on ${wall.wallId}`}
                                                pressed={wall.allowLivePreview === true}
                                                disabled={allowLivePreviewMutation.isPending}
                                                onPressedChange={(pressed) =>
                                                    allowLivePreviewMutation.mutate({
                                                        wallId: wall.wallId,
                                                        allowLivePreview: pressed
                                                    })
                                                }
                                            >
                                                {wall.allowLivePreview ? 'Enabled' : 'Disabled'}
                                            </Toggle>
                                        </td>
                                        <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                                            <div className="flex items-center justify-between gap-2">
                                                {wall.boundProjectId ? (
                                                    <Suspense
                                                        fallback={
                                                            <div className="space-y-1">
                                                                <div className="h-3 w-32 animate-pulse rounded bg-muted" />
                                                                <div className="h-3 w-20 animate-pulse rounded bg-muted" />
                                                            </div>
                                                        }
                                                    >
                                                        <WallBindingCell wall={wall} />
                                                    </Suspense>
                                                ) : (
                                                    <span>—</span>
                                                )}
                                                {wall.boundProjectId && (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={
                                                            unbindMutation.isPending ||
                                                            wall.boundSource === 'signage'
                                                        }
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            unbindMutation.mutate(wall.wallId);
                                                        }}
                                                    >
                                                        {wall.boundSource === 'signage'
                                                            ? 'Signage managed'
                                                            : 'Unbind'}
                                                    </Button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}

function WallBindingCell({
    wall
}: {
    wall: {
        boundProjectId?: string | null;
        boundCommitId?: string | null;
        boundSlideId?: string | null;
    };
}) {
    const { data } = useSuspenseQuery(
        adminWallBindingMetaQueryOptions({
            boundProjectId: wall.boundProjectId!,
            boundCommitId: wall.boundCommitId,
            boundSlideId: wall.boundSlideId
        })
    );

    return (
        <div className="flex flex-col">
            <span className="font-medium text-foreground">
                {data.projectName ?? wall.boundProjectId}
            </span>
            <span>
                {data.slideName
                    ? `Slide: ${data.slideName}`
                    : wall.boundSlideId
                      ? `Slide ID: ${wall.boundSlideId}`
                      : 'Slide: —'}
            </span>
        </div>
    );
}
