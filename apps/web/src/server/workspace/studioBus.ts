import {
    peers,
    scopedState,
    wallBindingSources,
    wallBindings,
    type PeerEntry
} from '~/lib/busState.state';
import { z } from '~/lib/zod';

import { getCluster } from '../cluster/access';
import { dbCol } from '../collections';
import { actorFromAuthContext, canEditProject } from '../projectAuthz';

const position = z.object({
    client: z.number().int().nonnegative(),
    clock: z.number().int().nonnegative()
});
const relative = z.object({
    type: position.nullish(),
    tname: z.literal('source').nullish(),
    item: position.nullish(),
    assoc: z.number().int().optional()
});
const packet = z.object({
    source: z.string().regex(/^[a-f0-9]{24}(:[a-f0-9]{32})?$/),
    path: z.string().max(256),
    seed: z.string().max(120).optional(),
    cursor: z.object({ anchor: relative, head: relative }).nullish(),
    request: z.uuid().optional(),
    version: z.number().int().nonnegative().optional(),
    update: z.string().max(900000).optional()
});
type Event =
    | { type: 'preview' }
    | { type: 'prepared'; id: string; boot: string }
    | { type: 'progress'; wall: string; ready: number; total: number; at: number; done: boolean }
    | { type: 'activate'; id: string; at: number }
    | { type: 'built'; wall?: string; id: string; hash: string; at: number; version: number }
    | { type: 'change'; path: string; version: number }
    | {
          type: 'cursor';
          peer: string;
          user: string;
          name: string;
          path: string;
          seed?: string;
          cursor: unknown;
      };
const subscriptions = new WeakMap<
    PeerEntry['peer'],
    { source: string; expires: number; sent: number }
>();
// Aggregate once per gateway. A common deadline still works if the coordinator leaves.
const rounds = new Map<
    string,
    { waiting: Set<string>; notify: () => void; recipients: Set<string> }
>();
type Build = Extract<Event, { type: 'built' }>;
const coordinators = new Map<
    string,
    { waiting: Set<string>; build: Build; ready: number; total: number }
>();
// One round per wall. A lost gateway cannot prevent a prepared screen's fallback.
export async function coordinate(source: string, candidate: Build) {
    // Studio can load the activated draft immediately, even without a bound wall.
    announce(source, { type: 'preview' });
    const project = source.split(':')[0];
    const walls = await dbCol.walls.find({ boundProjectId: project, boundSource: 'live' });
    for (const wall of walls) {
        if (!wall.boundCommitId || wall.programPreview) continue;
        const head = await dbCol.commits.liveSource(project, wall.boundCommitId);
        if (!head || (head.branch ?? '') !== (source.split(':')[1] ?? '')) continue;
        const build = { ...candidate, wall: wall.wallId, id: crypto.randomUUID() };
        const cluster = getCluster();
        const waiting = new Set(
            cluster
                ?.status()
                .members.filter((m) => m.connected && m.compatible)
                .map((m) => m.boot)
        );
        waiting.add(cluster?.boot ?? 'local');
        const round = { waiting, build, ready: 0, total: waiting.size };
        coordinators.set(build.id, round);
        const progress = (done: boolean) =>
            announce(source, {
                type: 'progress',
                wall: wall.wallId,
                at: build.at,
                ready: round.ready,
                total: round.total,
                done
            });
        progress(false);
        setTimeout(
            () => {
                if (coordinators.delete(build.id)) progress(true);
            },
            Math.max(0, build.at - Date.now())
        );
        announce(source, build);
    }
}
export function prepared(entry: PeerEntry, id: unknown) {
    if (typeof id !== 'string') return;
    const round = rounds.get(id);
    if (round?.waiting.delete(entry.peer.id) && !round.waiting.size) round.notify();
}
export async function deliverStudio(source: string, event: Event) {
    if (event.type === 'prepared') {
        const round = coordinators.get(event.id);
        if (round?.waiting.delete(event.boot)) {
            round.ready++;
            const { build, ready, total } = round;
            const done = !round.waiting.size;
            if (done) {
                coordinators.delete(event.id);
                announce(source, { type: 'activate', id: event.id, at: Date.now() + 320 });
            }
            announce(source, {
                type: 'progress',
                wall: build.wall!,
                ready,
                total,
                at: build.at,
                done
            });
        }
        return;
    }
    if (event.type === 'activate') {
        const round = rounds.get(event.id);
        if (!round) return;
        rounds.delete(event.id);
        const message = JSON.stringify({ ...event, type: 'studio_activate' });
        for (const id of round.recipients) peers.get(id)?.peer.send(message);
        return;
    }
    const payload = JSON.stringify({ type: 'studio', source, event });
    const now = Date.now();
    for (const entry of peers.values()) {
        if (
            event.type === 'change' &&
            entry.meta.specimen === 'editor' &&
            entry.meta.scope?.projectId === source.split(':')[0]
        )
            entry.peer.send(JSON.stringify({ type: 'studio_source', source }));
        const sub = subscriptions.get(entry.peer);
        if (
            entry.peer.id !== (event.type === 'cursor' ? event.peer : '') &&
            entry.meta.specimen === 'editor' &&
            sub?.source === source &&
            sub.expires > now
        )
            entry.peer.send(payload);
    }
    if (event.type !== 'built') return;
    const recipients = new Set<string>();
    const toSend = new Map<string, string>();
    for (const [wall, scopeId] of wallBindings) {
        if (wall !== event.wall) continue;
        const scope = scopedState.get(scopeId);
        if (
            !scope ||
            wallBindingSources.get(wall) !== 'live' ||
            scope.projectId !== source.split(':')[0]
        )
            continue;
        const head = await dbCol.commits.liveSource(scope.projectId, scope.commitId);
        if (!head || (head.branch ?? '') !== (source.split(':')[1] ?? '')) continue;
        const notice = JSON.stringify({
            type: 'studio_install',
            wall,
            project: scope.projectId,
            commit: scope.commitId,
            ...{ build: event }
        });
        for (const entry of peers.values()) {
            // Observers receive the same build and activation time, but never delay the wall.
            if (
                entry.meta.specimen === 'editor' &&
                entry.meta.scope?.projectId === scope.projectId &&
                entry.meta.scope.commitId === scope.commitId
            ) {
                toSend.set(entry.peer.id, notice);
            }
            if (
                entry.meta.specimen === 'gallery' &&
                entry.meta.wallId === wall &&
                (entry.meta.authContext?.user?.role === 'admin' ||
                    (entry.meta.authContext?.device?.kind === 'gallery' &&
                        entry.meta.authContext.device.wallId === wall))
            ) {
                toSend.set(entry.peer.id, notice);
            }
            if (
                (entry.meta.specimen === 'wall' || entry.meta.specimen === 'controller') &&
                entry.meta.wallId === wall
            ) {
                recipients.add(entry.peer.id);
                toSend.set(entry.peer.id, notice);
            }
        }
    }
    const notify = () =>
        announce(source, { type: 'prepared', id: event.id, boot: getCluster()?.boot ?? 'local' });
    if (!toSend.size) {
        notify();
        return;
    }
    rounds.set(event.id, { recipients: new Set(toSend.keys()), waiting: recipients, notify });
    setTimeout(() => rounds.delete(event.id), 4500);
    for (const [id, notice] of toSend) peers.get(id)?.peer.send(notice);
    if (!recipients.size) notify();
}
export function announce(source: string, event: Event) {
    void deliverStudio(source, event).catch(() => {});
    getCluster()?.relay({ kind: 'studio', source, payload: JSON.stringify(event) });
}
export async function studioMessage(entry: PeerEntry, input: unknown) {
    const data = packet.parse(input);
    const auth = entry.meta.authContext;
    if (entry.meta.specimen !== 'editor' || !auth?.user) return;
    const actor = actorFromAuthContext(auth);
    if (!actor) return;
    const { source, path, seed, cursor, request, version, update } = data;
    const [project, branch] = source.split(':');
    const now = Date.now();
    let sub = subscriptions.get(entry.peer);
    // Recheck access while the current grant still has time left. The editor pulses every
    // 3 s, so a connected editor never falls into a gap that silently drops studio events.
    if (!sub || sub.source !== source || sub.expires < now + 5000) {
        if (!(await canEditProject(actor, project))) {
            subscriptions.delete(entry.peer);
            return;
        }
        const sent = sub?.source === source ? sub.sent : 0;
        sub = { source, expires: Date.now() + 10000, sent };
        subscriptions.set(entry.peer, sub);
    }
    if (update && request && version !== undefined) {
        if (!path || path.split('/').some((p) => !p || p === '..' || p === '.')) return;
        const { workspaceRequest } = await import('./api');
        const response = await workspaceRequest(
            new Request('http://localhost/workspace', {
                method: 'POST',
                headers: { 'x-vizzy-workspace': '1' },
                body: JSON.stringify({ update, version })
            }),
            { authContext: auth },
            project,
            (branch ? 'branches/' + branch + '/' : '') + 'files/' + path
        );
        entry.peer.send(
            JSON.stringify({
                type: 'studio_reply',
                request,
                status: response.status,
                result: await response.json()
            })
        );
        return;
    }
    if (now - sub.sent < 45) return;
    sub.sent = now;
    announce(source, {
        type: 'cursor',
        peer: entry.peer.id,
        user: actor.email,
        name: actor.email.split('@')[0],
        path,
        seed,
        cursor
    });
}

const delivered = new WeakMap<PeerEntry['peer'], string>();
export function studioSnapshot(
    source: string,
    data: { generation: string; sequence: number; value: unknown; updated: number }
) {
    const signature = JSON.stringify([source, data.generation, data.value]);
    const payload = JSON.stringify({ type: 'studio_public', source, data });
    for (const { peer, meta } of peers.values()) {
        const sub = subscriptions.get(peer);
        if (
            meta.specimen !== 'editor' ||
            sub?.source !== source ||
            sub.expires < Date.now() ||
            delivered.get(peer) === signature
        )
            continue;
        peer.send(payload);
        delivered.set(peer, signature);
    }
}
