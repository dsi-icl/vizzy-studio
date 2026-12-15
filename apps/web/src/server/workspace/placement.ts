import { createHash } from 'node:crypto';

import type { Release } from './runs';

export type Candidate = { boot: string; node: string; capacity: number; free: number };
// Prefer nodes with headroom for new work. Keep current owners in place.
export function pressureMonitor() {
    let saturated = false;
    return (load: number, freeRatio: number) => {
        if (load > 1.2 || freeRatio < 0.05) saturated = true;
        else if (load < 0.9 && freeRatio > 0.1) saturated = false;
        return saturated;
    };
}
export function placement(key: string, members: Candidate[]) {
    return members
        .filter((m) => m.capacity > 0)
        .map((m) => {
            const hash = createHash('sha256')
                .update(JSON.stringify([key, m.node]))
                .digest()
                .readUInt32BE();
            return { m, score: -Math.log((1 + hash) / 4294967297) / m.capacity };
        })
        .sort((a, b) => a.score - b.score || a.m.boot.localeCompare(b.m.boot))
        .map(({ m }) => m);
}

// Selection is by the presentation publication pointer. Neither Git HEAD nor a
// wall's pinned revision is a deployment pointer for a project service.
export function servicePlan(
    r: Release,
    project: {
        defaultStageId: string;
        stages: { id: string; archivedAt?: unknown; publishedCommitId?: unknown }[];
    },
    bound: boolean
) {
    const stage = project.stages.find((s) => s.id === project.defaultStageId && !s.archivedAt);
    if (!stage || stage.id !== r.stage || String(stage.publishedCommitId) !== r._id) return [];
    return Object.entries(r.services ?? {}).filter(([, s]) => s.mode === 'always' || bound);
}

export function admission() {
    const waiting = new Map<string, number>();
    return (id: string, rank: number, owns: boolean, now = performance.now()) => {
        if (owns || rank === 0) {
            waiting.delete(id);
            return true;
        }
        if (rank < 0) return false;
        const since = waiting.get(id) ?? now;
        if (waiting.size >= 2048) waiting.clear();
        waiting.set(id, since);
        return now - since >= Math.min(rank * 300, 1200);
    };
}
