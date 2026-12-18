import type { discover } from './workspace';
export type SourceBranch = {
    key: string;
    name: string;
    commit: string;
    dirty: boolean;
    archived: boolean;
};
export type Tree = {
    lastPush?: { by: string; commit: string; version: number };
    refName?: string;
    namedRef?: boolean;
    gitHidden?: boolean;
    version: number;
    commit: string;
    dirty: boolean;
    files: { path: string; hash: string; size: number; revision?: string }[];
    entries: ReturnType<typeof discover>;
};
export function workspaceUrl(id: string) {
    const [project, branch] = id.split(':');
    return '/api/projects/' + project + '/workspace/' + (branch ? 'branches/' + branch + '/' : '');
}
export async function workspace<T>(
    id: string,
    route: string,
    method = 'GET',
    body?: unknown
): Promise<T> {
    const response = await fetch(workspaceUrl(id) + route, {
        method,
        headers: { 'x-vizzy-workspace': '1', 'content-type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store'
    });
    const data = await response.json();
    if (!response.ok)
        throw Object.assign(Error(data.error ?? 'Workspace unavailable'), {
            status: response.status
        });
    return data;
}
