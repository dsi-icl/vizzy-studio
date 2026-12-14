import { SourceMap } from 'node:module';

import type { Collection } from 'mongodb';

import type { Bundle } from './build';

type Program = Bundle['programs'][number];
export type Trace = { logs: string[]; exception?: string; location?: string };
type Event = Trace & { path: string; artifact: string; target: string; at: number };
export type Journal = { _id: string; events: Event[]; expires: Date };
export type Observer = (packet: unknown) => void;

// Frames are guest-controlled. Never resolve paths on disk or forward a raw stack.
export function decodeTrace(program: Program, packet: unknown): Trace {
    const data = packet as { logs?: unknown; exception?: unknown; stack?: unknown } | null;
    const lines = Array.isArray(data?.logs) ? data.logs.slice(0, 8) : [];
    const trace: Trace = {
        logs: lines.filter((v): v is string => typeof v === 'string').map((v) => v.slice(0, 400))
    };
    if (typeof data?.exception !== 'string') return trace;
    trace.exception = data.exception.slice(0, 384) || 'Exception';
    if (typeof data.stack !== 'string') return trace;
    try {
        const map =
            program.map &&
            new SourceMap({
                version: 3,
                file: 'vizzy.js',
                sourceRoot: '',
                sourcesContent: [],
                names: [],
                ...program.map
            });
        for (const match of data.stack.slice(0, 2048).matchAll(/vizzy\.js:(\d{1,7}):(\d{1,7})/g)) {
            const entry = map?.findEntry(Number(match[1]) - 1, Number(match[2]) - 1);
            if (
                entry &&
                'originalSource' in entry &&
                entry.originalSource?.startsWith('code:') &&
                !['code:root', 'code:sdk'].includes(entry.originalSource)
            ) {
                trace.location =
                    entry.originalSource.slice(5, 261) +
                    ':' +
                    (entry.originalLine + 1) +
                    ':' +
                    (entry.originalColumn + 1);
                break;
            }
        }
    } catch {
        /* A missing or incompatible map must not change execution. */
    }
    return trace;
}
const lifetime = 3600000;
export function observe(
    journal: Collection<Journal> | undefined,
    project: string,
    program: Program,
    artifact: string,
    target: string
): Observer | undefined {
    if (!journal) return;
    return (packet) => {
        const trace = decodeTrace(program, packet);
        if (!trace.logs.length && !trace.exception) return;
        const at = Date.now();
        const event = {
            ...trace,
            path: program.path.slice(0, 256),
            artifact,
            target: target.slice(0, 128),
            at
        };
        // Never delay a lease checkpoint for a diagnostic write.
        void journal
            .updateOne(
                { _id: project },
                {
                    $push: { events: { $each: [event], $slice: -32 } },
                    $max: { expires: new Date(at + lifetime) }
                },
                { upsert: true }
            )
            .catch(() => {});
    };
}
export async function recentEvents(journal: Collection<Journal>, project: string) {
    const row = await journal.findOne({ _id: project });
    return (row?.events ?? []).filter((e) => e.at > Date.now() - lifetime).reverse();
}
