import { randomUUID } from 'node:crypto';

import type { Collection } from 'mongodb';

import { claim, type Run } from './runs';

export const feedKey = (project: string) => 'workspace-feed.bitcoin.' + project;
const endpoint = 'wss://ws.blockchain.info/inv';
type Transaction = { hash: string; time: number; outputs: number; satoshis: number };
export type BitcoinSnapshot = { transactions: Transaction[]; updated: number };

export function transaction(raw: unknown): Transaction | undefined {
    if (typeof raw !== 'string' || raw.length > 256000) return;
    try {
        const { op, x } = JSON.parse(raw);
        if (
            op !== 'utx' ||
            typeof x.hash !== 'string' ||
            !/^[a-f0-9]{64}$/.test(x.hash) ||
            !Number.isSafeInteger(x.time) ||
            !Array.isArray(x.out)
        )
            return;
        let satoshis = 0;
        for (const out of x.out) {
            if (!Number.isSafeInteger(out.value) || out.value < 0) return;
            satoshis += out.value;
        }
        if (!Number.isSafeInteger(satoshis)) return;
        return { hash: x.hash, time: x.time, outputs: x.out.length, satoshis };
    } catch {
        return;
    }
}

type Session = {
    opened: number;
    socket: WebSocket;
    attempt: string;
    data: BitcoinSnapshot;
    timer: ReturnType<typeof setTimeout>;
};
// The destination and subscription are host constants. Projects can only read snapshots.
export function feedBroker(
    runs: Collection<Run>,
    allowed: (project: string) => Promise<boolean>,
    open = () => new WebSocket(endpoint)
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
    }
    async function sample(project: string) {
        try {
            if (stopped || !(await allowed(project))) {
                close(project);
                return;
            }
            const id = 'bitcoin:' + project;
            let s = sessions.get(project);
            const start = performance.now();
            const run = await claim(runs, id, owner, s?.attempt, project);
            if (!run) {
                close(project);
                const row = await runs.findOne(
                    { _id: id, $expr: { $gt: ['$until', '$$NOW'] } },
                    { readConcern: { level: 'majority' } }
                );
                return row?.state ? (JSON.parse(row.state) as BitcoinSnapshot) : undefined;
            }
            if (stopped || performance.now() - start >= 12000) {
                close(project);
                return;
            }
            if (s && !run.continued) {
                close(project);
                s = undefined;
            }
            if (s && sessions.get(project) !== s) s = undefined;
            if (s && s.socket.readyState >= 2 && performance.now() - s.opened >= 10000) {
                close(project);
                s = undefined;
            }
            if (!s) {
                const socket = open();
                const data: BitcoinSnapshot = run.state
                    ? JSON.parse(run.state)
                    : { transactions: [], updated: 0 };
                socket.onopen = () => socket.send(JSON.stringify({ op: 'unconfirmed_sub' }));
                socket.onerror = () => socket.close();
                socket.onmessage = ({ data: raw }) => {
                    if (sessions.get(project)?.socket !== socket) return;
                    const item = transaction(raw);
                    if (!item || data.transactions.some((t) => t.hash === item.hash)) return;
                    data.transactions = [item, ...data.transactions].slice(0, 64);
                    data.updated = Date.now();
                };
                s = {
                    opened: performance.now(),
                    socket,
                    attempt: run.attempt,
                    data,
                    timer: setTimeout(() => close(project), 12000)
                };
                sessions.set(project, s);
            }
            clearTimeout(s.timer);
            s.timer = setTimeout(() => close(project), 12000 - (performance.now() - start));
            s.attempt = run.attempt;
            const state = JSON.stringify(s.data);
            const saved = await runs.updateOne(
                { _id: id, attempt: run.attempt, owner, $expr: { $gt: ['$until', '$$NOW'] } },
                { $set: { state }, $currentDate: { updated: true } },
                { writeConcern: { w: 'majority' } }
            );
            if (!saved.matchedCount) {
                close(project);
                return;
            }
            return JSON.parse(state) as BitcoinSnapshot;
        } catch {
            close(project);
            console.warn('[Workspace] Bitcoin feed unavailable for', project);
            return;
        }
    }
    function prune(active: Set<string>) {
        for (const project of sessions.keys()) if (!active.has(project)) close(project);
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
