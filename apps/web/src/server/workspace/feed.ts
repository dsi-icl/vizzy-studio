import { randomUUID } from 'node:crypto';

import type { Collection } from 'mongodb';

import { claim, leaseMs, yieldLease, type Run } from './runs';

export type Binding = { name: string; url: string; subscribe?: string; digest: string };
type Snapshot = { messages: Array<{ sequence: number; data: unknown }>; updated: number };
export type FeedSamples = Record<string, Snapshot | undefined>;
function append(data: Snapshot, raw: unknown) {
    if (typeof raw !== 'string' || raw.length > 16384 || Buffer.byteLength(raw) > 16384) return;
    try {
        const value = JSON.parse(raw);
        const message = { sequence: (data.messages[0]?.sequence ?? 0) + 1, data: value };
        if (Buffer.byteLength(JSON.stringify(message)) > 16384) return;
        const messages = [message, ...data.messages.slice(0, 63)];
        while (Buffer.byteLength(JSON.stringify(messages)) > 24576) messages.pop();
        data.messages = messages;
        data.updated = Date.now();
    } catch {
        return;
    }
}
type Session = {
    opened: number;
    failures: number;
    retryAt?: number;
    socket: WebSocket;
    attempt: string;
    data: Snapshot;
    timer: ReturnType<typeof setTimeout>;
};
// The destination and subscription are host constants. Projects can only read snapshots.
export function feedBroker(
    runs: Collection<Run>,
    allowed: (project: string) => Promise<Binding[]>,
    open = (binding: Binding) => new WebSocket(binding.url),
    now = () => performance.now()
) {
    const owner = randomUUID();
    const sessions = new Map<string, Session>();
    let stopped = false;
    function close(project: string) {
        const s = sessions.get(project);
        if (!s) return;
        sessions.delete(project);
        clearTimeout(s.timer);
        s.socket.close();
        void yieldLease(runs, project, owner, s.attempt).catch(() => {});
    }
    function schedule(session: Session) {
        if (session.retryAt !== undefined) return;
        session.retryAt = now() + Math.min(60000, 2000 * 2 ** Math.min(5, session.failures));
        session.failures++;
    }
    async function read(project: string, binding: Binding, id: string) {
        try {
            let s = sessions.get(id);
            const start = performance.now();
            const run = await claim(runs, id, owner, s?.attempt, project);
            if (!run) {
                close(id);
                const row = await runs.findOne(
                    { _id: id, $expr: { $gt: ['$until', '$$NOW'] } },
                    { readConcern: { level: 'majority' } }
                );
                return row?.state ? (JSON.parse(row.state) as Snapshot) : undefined;
            }
            if (stopped || performance.now() - start >= leaseMs - 250) {
                close(id);
                return;
            }
            if (s && !run.continued) {
                close(id);
                s = undefined;
            }
            if (s && sessions.get(id) !== s) s = undefined;
            // Keep renewing the lease and checkpoint while the provider is unavailable.
            // Base retries on disconnect time, not the age of the old connection.
            if (s && s.socket.readyState === 0 && now() - s.opened >= 15000 && !s.retryAt) {
                schedule(s);
                s.socket.close();
            }
            if (s && s.socket.readyState >= 2) schedule(s);
            if (!s || (s.retryAt !== undefined && now() >= s.retryAt)) {
                const data: Snapshot =
                    s?.data ?? (run.state ? JSON.parse(run.state) : { messages: [], updated: 0 });
                const failures = s?.failures ?? 0;
                if (s) close(id);
                const socket = open(binding);
                socket.onopen = () => {
                    if (binding.subscribe && sessions.get(id)?.socket === socket)
                        socket.send(binding.subscribe);
                };
                socket.onclose = () => {
                    const current = sessions.get(id);
                    if (current?.socket === socket) schedule(current);
                };
                socket.onerror = () => socket.close();
                socket.onmessage = ({ data: raw }) => {
                    if (sessions.get(id)?.socket !== socket) return;
                    const current = sessions.get(id)!;
                    if (current.retryAt !== undefined) return;
                    const prior = data.messages;
                    append(data, raw);
                    if (prior !== data.messages) current.failures = 0;
                };
                s = {
                    opened: now(),
                    failures,
                    socket,
                    attempt: run.attempt,
                    data,
                    timer: setTimeout(() => close(id), leaseMs - 250)
                };
                sessions.set(id, s);
            }
            clearTimeout(s.timer);
            s.timer = setTimeout(() => close(id), leaseMs - 250 - (performance.now() - start));
            s.attempt = run.attempt;
            const state = JSON.stringify(s.data);
            const saved = await runs.updateOne(
                { _id: id, attempt: run.attempt, owner, $expr: { $gt: ['$until', '$$NOW'] } },
                { $set: { state }, $currentDate: { updated: true } },
                { writeConcern: { w: 'majority' } }
            );
            if (!saved.matchedCount) {
                close(id);
                return;
            }
            return JSON.parse(state) as Snapshot;
        } catch {
            close(id);
            console.warn('[Workspace] Input unavailable for', project);
            return;
        }
    }
    async function sample(project: string): Promise<FeedSamples> {
        const prefix = 'input:' + project + ':';
        let inputs: Binding[] = [];
        try {
            if (!stopped) inputs = await allowed(project);
        } catch {
            console.warn('[Workspace] Cannot load inputs', project);
        }
        const keys = inputs.map((b) => prefix + b.name + ':' + b.digest);
        for (const id of sessions.keys())
            if (id.startsWith(prefix) && !keys.includes(id)) close(id);
        if (stopped) return {};
        const values = await Promise.all(inputs.map((b, i) => read(project, b, keys[i])));
        return Object.fromEntries(inputs.map((b, i) => [b.name, values[i]]));
    }
    function prune(active: Set<string>) {
        for (const id of sessions.keys()) if (!active.has(id.split(':')[1])) close(id);
    }
    return {
        sample,
        prune,
        stop() {
            stopped = true;
            prune(new Set());
        }
    };
}
