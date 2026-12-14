import type { Readable, Writable } from 'node:stream';

export const socketPath = '/run/vizzy/agent.sock';
export const hello = 'vizzy/1';
export const maxPacket = 12_000_000;
export const idleMs = 12_000;
export const budgetMs = 5000;
export type GuestRequest = { code: string; trace?: boolean } | { args: unknown[] };
export type PoolStatus = { capacity: number; warm: number; active: number; starting: number };
export function readStatus(line: string): PoolStatus {
    const { capacity, warm, active, starting } = JSON.parse(line);
    if (
        ![capacity, warm, active, starting].every((n) => Number.isInteger(n) && n >= 0) ||
        capacity < 1 ||
        capacity > 16 ||
        warm + active + starting > capacity
    )
        throw Error('Invalid supervisor status');
    return { capacity, warm, active, starting };
}

// One outstanding request at a time. Any extra frame ends the session.
export function exchangeChannel(
    input: Readable,
    output: Writable,
    dispose: () => void,
    limit = maxPacket
) {
    let closed = false;
    let pending: { resolve: (line: string) => void; reject: (reason: Error) => void } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let parts: Buffer[] = [];
    let bytes = 0;
    function close(reason = new Error('Runtime closed')) {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        pending?.reject(reason);
        pending = undefined;
        parts = [];
        dispose();
    }
    input
        .on('error', () => close())
        .on('end', () => close())
        .on('close', () => close());
    output.on('error', () => close());
    input.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        const end = chunk.indexOf(10);
        if (!pending || bytes > limit || (end >= 0 && end !== chunk.length - 1)) return close();
        parts.push(chunk);
        if (end < 0) return;
        clearTimeout(timer);
        const line = Buffer.concat(parts, bytes).toString('utf8', 0, bytes - 1);
        bytes = 0;
        parts = [];
        const request = pending;
        pending = undefined;
        request.resolve(line);
    });
    return {
        close,
        exchange(packet?: string, ms = budgetMs) {
            return new Promise<string>((resolve, reject) => {
                if (closed || pending) return reject(new Error('Runtime unavailable'));
                pending = { resolve, reject };
                timer = setTimeout(() => close(new Error('Runtime deadline exceeded')), ms);
                if (packet !== undefined) output.write(packet + '\n');
            });
        }
    };
}
