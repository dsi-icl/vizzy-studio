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
    | { type: 'prepared'; id: string; boot: string }
    | { type: 'activate'; id: string; at: number }
    | { type: 'built'; id: string; hash: string; at: number; version: number }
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
const coordinators = new Map<string, Set<string>>();
export function coordinate(source: string, build: Extract<Event, { type: 'built' }>) {
    const cluster = getCluster();
    const waiting = new Set(
        cluster
            ?.status()
            .members.filter((m) => m.connected && m.compatible)
            .map((m) => m.boot)
    );
    waiting.add(cluster?.boot ?? 'local');
    coordinators.set(build.id, waiting);
    setTimeout(() => coordinators.delete(build.id), 4500);
    announce(source, build);
}
export function prepared(entry: PeerEntry, id: unknown) {
    if (typeof id !== 'string') return;
    const round = rounds.get(id);
    if (round?.waiting.delete(entry.peer.id) && !round.waiting.size) round.notify();
}
export async function deliverStudio(source: string, event: Event) {
    if (event.type === 'prepared') {
        const waiting = coordinators.get(event.id);
        if (waiting?.delete(event.boot) && !waiting.size) {
            coordinators.delete(event.id);
            announce(source, { type: 'activate', id: event.id, at: Date.now() + 320 });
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
            event.type !== 'cursor' &&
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
        const scope = scopedState.get(scopeId);
        if (
            !scope ||
            wallBindingSources.get(wall) !== 'live' ||
            scope.projectId !== source.split(':')[0]
        )
            continue;
        const head = await dbCol.commits.findById(scope.commitId);
        if (!head?.isMutableHead || (head.workspaceBranch ?? '') !== (source.split(':')[1] ?? ''))
            continue;
        const notice = JSON.stringify({
            type: 'studio_install',
            wall,
            project: scope.projectId,
            commit: scope.commitId,
            ...{ build: event }
        });
        for (const entry of peers.values()) {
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
    if (!recipients.size) {
        notify();
        return;
    }
    rounds.set(event.id, { recipients, waiting: new Set(recipients), notify });
    setTimeout(() => rounds.delete(event.id), 4500);
    for (const [id, notice] of toSend) peers.get(id)?.peer.send(notice);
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
    if (!sub || sub.source !== source || sub.expires < now) {
        if (!(await canEditProject(actor, project))) return;
        sub = { source, expires: now + 10000, sent: 0 };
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
