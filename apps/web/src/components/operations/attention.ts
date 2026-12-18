import { queryOptions, useQuery } from '@tanstack/react-query';

import { adminDevicesQueryOptions, adminWallsQueryOptions } from '~/server/admin.queries';
import { $programHealth } from '~/server/operations.fns';

export const programHealthQueryOptions = () =>
    queryOptions({
        queryKey: ['program-health'],
        queryFn: () => $programHealth(),
        refetchInterval: 30000,
        retry: false
    });

export type AttentionItem = {
    id: string;
    level: 'error' | 'warn' | 'info';
    title: string;
    body: string;
    /** Where the person goes to act on it. */
    to?: { to: string; params?: Record<string, string>; search?: Record<string, string> };
    action?: string;
    /** Run the check again (programmable services). */
    recheck?: boolean;
};

/**
 * What needs attention in the facility (decision 56), from the data Vizzy holds today: screens
 * enrolled on a wall that are not connected, devices waiting for enrolment, and the programmable
 * services check. Hardware state from OVE-HWM needs the facility API (decisions 17 to 20).
 */
export function useFacilityAttention() {
    const walls = useQuery({ ...adminWallsQueryOptions(), refetchInterval: 30000 });
    const devices = useQuery({ ...adminDevicesQueryOptions(), refetchInterval: 30000 });
    const health = useQuery(programHealthQueryOptions());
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
    for (const wall of walls.data ?? []) {
        const total = wall.assignedScreenCount ?? 0;
        const online = wall.assignedConnectedNodes ?? 0;
        if (!total || online >= total) continue;
        const missing = total - online;
        items.push({
            id: 'wall:' + wall.wallId,
            level: online === 0 && wall.boundProjectId ? 'error' : 'warn',
            title:
                online === 0
                    ? `${wall.name || wall.wallId}: no screens connected`
                    : `${wall.name || wall.wallId}: ${missing} ${missing === 1 ? 'screen' : 'screens'} not connected`,
            body: `${online} of ${total} enrolled screens are connected.${wall.boundProjectId ? ' Something is showing on this wall.' : ''}`,
            to: { to: '/admin/walls/$wallId', params: { wallId: wall.wallId } },
            action: 'Investigate'
        });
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
    return {
        items,
        errors: items.filter((i) => i.level === 'error').length,
        warnings: items.filter((i) => i.level === 'warn').length,
        loading: walls.isPending,
        recheck: () => void health.refetch(),
        rechecking: health.isFetching
    };
}
