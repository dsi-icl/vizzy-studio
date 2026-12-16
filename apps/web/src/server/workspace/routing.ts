import { randomUUID } from 'node:crypto';
import { freemem, totalmem, loadavg, availableParallelism } from 'node:os';

import { z } from '~/lib/zod';
import { getCluster } from '~/server/cluster/access';

import { hasRuntimeCapacity, runtimeSlots } from './isolate';
import { placement, pressureMonitor } from './placement';
import { WorkspaceError } from './store';

const call = z.object({
    preview: z
        .object({
            source: z.string().regex(/^[a-f0-9]{24}(:[a-f0-9]{32})?$/),
            owner: z.uuid(),
            generation: z.uuid(),
            epoch: z.number().int(),
            sequence: z.number().int()
        })
        .optional(),
    project: z.string().regex(/^[a-f0-9]{24}$/),
    artifact: z.string().regex(/^[a-f0-9]{64}$/),
    name: z.string().max(256),
    wall: z.string().max(256),
    args: z.array(z.unknown()).length(3)
});
export type Invocation = z.infer<typeof call>;
const checkpoint = z.object({
    type: z.literal('checkpoint'),
    project: z.string(),
    id: z.string(),
    release: z.string(),
    source: z.string(),
    sequence: z.number().int(),
    updated: z.number(),
    value: z.unknown(),
    contract: z.number().optional()
});
export type Snapshot = z.infer<typeof checkpoint>;
const frame = z.discriminatedUnion('type', [
    checkpoint,
    z.object({
        type: z.literal('cached'),
        id: z.string().max(256),
        release: z.string().max(64),
        sequence: z.number().int().positive()
    }),
    z.object({
        type: z.literal('standby'),
        id: z.string(),
        release: z.string(),
        sequence: z.number().int(),
        state: z.string().max(64012)
    }),
    z.object({
        type: z.literal('slots'),
        pressure: z.boolean().optional(),
        capacity: z.number().int().nonnegative(),
        free: z.number().int().nonnegative()
    }),
    z.object({ type: z.literal('wake'), id: z.string().max(512) }),
    z.object({ type: z.literal('invoke'), id: z.uuid(), call }),
    z.object({
        type: z.literal('reply'),
        id: z.uuid(),
        error: z.number().optional(),
        result: z.unknown()
    })
]);
type Message = z.infer<typeof frame>;
export function createRouter() {
    const pressure = pressureMonitor();
    const copies = new Map<
        string,
        { release: string; sequence: number; at: number; boot: string }
    >();
    function cached(id: string, release: string, sequence: number, boot: string) {
        if (copies.size >= 256) copies.delete(copies.keys().next().value!);
        copies.set(id, { release, sequence, boot, at: performance.now() });
    }
    function standby(id: string, release: string) {
        const copy = copies.get(id);
        if (!copy || copy.release !== release || performance.now() - copy.at > 3000) return;
        const node = candidates(id).find((m) => m.boot === copy.boot)?.node;
        if (node) return { node, sequence: copy.sequence };
    }
    function acknowledge(id: string, release: string, sequence: number) {
        const boot = getCluster()?.boot;
        if (!boot) return;
        cached(id, release, sequence, boot);
        send({ type: 'cached', id, release, sequence });
    }
    const peers = new Map<
        string,
        { pressure?: boolean; capacity: number; free: number; seen: number }
    >();
    const pending = new Map<
        string,
        { peer: string; finish: (result: unknown, error?: number) => void }
    >();
    let available = false;
    let wake: ((id: string) => void) | undefined;
    function send(message: Message, to?: string) {
        if (message.type === 'wake') wake?.(message.id);
        return getCluster()?.workspace.send(JSON.stringify(message), to);
    }
    function advertise(ready: boolean) {
        available = ready;
        const cluster = getCluster();
        if (!cluster) return;
        for (const [key, member] of peers)
            if (performance.now() - member.seen > 3000) peers.delete(key);
        const slots = ready
            ? {
                  ...runtimeSlots(),
                  pressure: pressure(loadavg()[0] / availableParallelism(), freemem() / totalmem())
              }
            : { capacity: 0, free: 0 };
        peers.set(cluster.boot, { ...slots, seen: performance.now() });
        send({ type: 'slots', ...slots });
    }
    function candidates(key: string) {
        return placement(
            key,
            (getCluster()?.status().members ?? []).flatMap((m) => {
                const p = peers.get(m.boot);
                return p &&
                    performance.now() - p.seen < 3000 &&
                    m.connected &&
                    !m.draining &&
                    m.compatible
                    ? [
                          {
                              ...p,
                              capacity: p.pressure ? Math.max(1, p.capacity / 4) : p.capacity,
                              boot: m.boot,
                              node: m.node
                          }
                      ]
                    : [];
            })
        );
    }
    function receive(
        body: string,
        peer: string,
        hooks: {
            standby: (id: string, release: string, sequence: number, state: string) => void;
            snapshot: (s: Snapshot) => void;
            wake: (id: string) => void;
            invoke: (call: Invocation) => Promise<unknown>;
        }
    ) {
        let msg: Message;
        try {
            msg = frame.parse(JSON.parse(body));
        } catch {
            return;
        }
        switch (msg.type) {
            case 'slots':
                peers.set(peer, { ...msg, seen: performance.now() });
                return;
            case 'cached':
                cached(msg.id, msg.release, msg.sequence, peer);
                return;
            case 'standby':
                try {
                    hooks.standby(msg.id, msg.release, msg.sequence, msg.state);
                } catch {
                    /* Reconcile from the durable checkpoint. */
                }
                return;
            case 'checkpoint':
                hooks.snapshot(msg);
                return;
            case 'wake':
                hooks.wake(msg.id);
                return;
            case 'reply': {
                const entry = pending.get(msg.id);
                if (entry?.peer === peer) entry.finish(msg.result, msg.error);
                return;
            }
            case 'invoke': {
                const { id, call } = msg;
                if (!available || (!call.preview && !hasRuntimeCapacity(call.project)))
                    return send({ type: 'reply', id, error: 503, result: null }, peer);
                void hooks
                    .invoke(call)
                    .then((result) => send({ type: 'reply', id, result: result ?? null }, peer))
                    .catch((e) =>
                        send(
                            {
                                type: 'reply',
                                id,
                                error: e instanceof WorkspaceError ? e.status : 503,
                                result: null
                            },
                            peer
                        )
                    );
            }
        }
    }
    async function route(request: Invocation, local: () => Promise<unknown>) {
        const cluster = getCluster();
        if (request.preview) {
            if (!cluster || pending.size >= 64) return local();
            for (const peer of candidates(request.preview.source + '/' + request.name)) {
                if (peer.boot === cluster.boot || !peer.free) continue;
                try {
                    return await sendCall(request, peer.boot, 1700);
                } catch (error) {
                    if (!(error instanceof WorkspaceError && error.status === 503)) throw error;
                }
            }
            return local();
        }
        if (!cluster || (available && hasRuntimeCapacity(request.project))) return local();
        const target = candidates(request.project).find(
            (p) => p.boot !== cluster.boot && p.free > 0
        );
        if (!target || pending.size >= 64) return local();
        return sendCall(request, target.boot, 28000);
    }
    function sendCall(request: Invocation, boot: string, deadline: number) {
        const id = randomUUID();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => finish(null, request.preview ? 503 : 504), deadline);
            function finish(value: unknown, error?: number) {
                clearTimeout(timer);
                pending.delete(id);
                if (error)
                    reject(new WorkspaceError('Remote function unavailable or failed', error));
                else resolve(value);
            }
            pending.set(id, { peer: boot, finish });
            if (!send({ type: 'invoke', call: request, id }, boot)) finish(null, 503);
        });
    }
    return {
        send,
        receive,
        route,
        advertise,
        candidates,
        standby,
        acknowledge,
        onWake(fn?: (id: string) => void) {
            wake = fn;
        }
    };
}
export const routing = createRouter();
