import { queryOptions, useQuery } from '@tanstack/react-query';

import type { $adminDevicesList, $adminListWalls } from '~/server/admin.fns';
import { adminDevicesQueryOptions, adminWallsQueryOptions } from '~/server/admin.queries';
import { $programHealth } from '~/server/operations.fns';

import { heldAttention, partialCounts, wallAttention, type AttentionItem } from './wallAttention';

export const programHealthQueryOptions = () =>
    queryOptions({
        queryKey: ['program-health'],
        queryFn: () => $programHealth(),
        refetchInterval: 30000,
        retry: false
    });

type Source<T> = { data?: T; isPending: boolean; isError: boolean };
type Wall = Awaited<ReturnType<typeof $adminListWalls>>[number];
type Device = Awaited<ReturnType<typeof $adminDevicesList>>[number];
type Health = Awaited<ReturnType<typeof $programHealth>>;

/**
 * What needs attention in the facility (decision 56), from the data Vizzy holds today: screens
 * enrolled on a wall that are not connected, devices waiting for enrolment, and the programmable
 * services check. Hardware state from OVE-HWM needs the facility API (decisions 17 to 20).
 * `state` is `ready` only once every check answered: a pending check is `loading`, and walls or
 * devices that could not be read are an `error`, never "all clear".
 */
/** Shown on the Facility page and named by the rail's marker when walls or devices fail to load. */
export const ATTENTION_FAILED = 'Could not check the walls and devices';

export function facilityAttention(
    walls: Source<Wall[]>,
    devices: Source<Device[]>,
    health: Source<Health>
) {
    const items: AttentionItem[] = [];
    if (health.isError)
        items.push({
            id: 'program-health',
            level: 'error',
            title: 'Cannot verify programmable services',
            body: 'New previews and programmable releases may fail on this server. Existing slides can still display.',
            recheck: true
        });
    else if (health.data?.state === 'unavailable')
        items.push({
            id: 'program-health',
            level: 'error',
            title: 'Preview compiler unavailable',
            body:
                `New previews and programmable releases may fail. Check ${health.data.mode} and its logs. Existing slides can still display.` +
                (health.data.mode === 'Development Docker'
                    ? ' Start Docker and run bun run dev:setup to install the guest image.'
                    : ''),
            recheck: true
        });
    else if (health.data?.state === 'busy')
        items.push({
            id: 'program-health',
            level: 'warn',
            title: 'No free runtime slots',
            body: `Every slot on ${health.data.mode} is in use. New previews wait until one frees up.`,
            to: { to: '/admin/capacity' },
            action: 'Investigate'
        });
    const stopped = health.data?.stopped ?? [];
    if (stopped.length)
        items.push({
            id: 'program-engine',
            level: 'error',
            title:
                stopped.length === 1
                    ? `${stopped[0]!.name}: server code stopped`
                    : `Server code stopped for ${stopped.length} programs`,
            body: `${stopped[0]!.reason[0]!.toUpperCase() + stopped[0]!.reason.slice(1)}. This server creates no more guests for ${stopped.length === 1 ? 'it' : 'them'} and resumes once the container engine answers.`,
            to: { to: '/admin/capacity' },
            action: 'Investigate'
        });
    const cannotStart = health.data?.cannotStart;
    if (cannotStart)
        items.push({
            id: 'program-engine-start',
            level: 'error',
            title: 'Container engine answers but cannot start guests',
            body: `${cannotStart.failedProbes} ${cannotStart.failedProbes === 1 ? 'probe start' : 'probe starts'} failed since ${new Date(cannotStart.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. This server tries one guest at a time, waiting longer after each failure, and resumes once one starts. Check the container engine.`,
            to: { to: '/admin/capacity' },
            action: 'Investigate'
        });
    const partial = partialCounts(walls.data ?? []);
    if (partial) items.push(partial);
    for (const wall of walls.data ?? []) {
        const item = wallAttention(wall);
        if (item) items.push(item);
        const held = heldAttention(wall);
        if (held) items.push(held);
    }
    const pending = (devices.data ?? []).filter((d) => d.status === 'pending').length;
    if (pending)
        items.push({
            id: 'devices:pending',
            level: 'info',
            title: `${pending} ${pending === 1 ? 'device' : 'devices'} awaiting enrolment`,
            body: 'Enrol them on their wall by scanning the code they show.',
            to: { to: '/admin/devices', search: { status: 'pending' } },
            action: 'Review'
        });
    const order = { error: 0, warn: 1, info: 2 } as const;
    items.sort((a, b) => order[a.level] - order[b.level]);
    const state: 'loading' | 'error' | 'ready' =
        walls.isError || devices.isError
            ? 'error'
            : walls.isPending || devices.isPending || health.isPending
              ? 'loading'
              : 'ready';
    return {
        items,
        /** One count for the rail badge and the list: every item shown under Needs attention. */
        count: items.length,
        state,
        errors: items.filter((i) => i.level === 'error').length,
        warnings: items.filter((i) => i.level === 'warn').length
    };
}

export function useFacilityAttention() {
    const walls = useQuery({ ...adminWallsQueryOptions(), refetchInterval: 30000 });
    const devices = useQuery({ ...adminDevicesQueryOptions(), refetchInterval: 30000 });
    const health = useQuery(programHealthQueryOptions());
    return {
        ...facilityAttention(walls, devices, health),
        recheck: () => void health.refetch(),
        rechecking: health.isFetching,
        retry: () => {
            void walls.refetch();
            void devices.refetch();
        },
        retrying: walls.isFetching || devices.isFetching
    };
}
