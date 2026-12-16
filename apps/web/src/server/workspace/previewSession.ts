import { randomUUID } from 'node:crypto';

import type { ClientSession } from 'mongodb';

import { z } from '~/lib/zod';

import { collections } from '../collections';
import { digest, WorkspaceError } from './store';

const samples = z.record(
    z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/),
    z.object({
        updated: z.number(),
        messages: z.array(z.object({ sequence: z.number().int(), data: z.unknown() })).max(64)
    })
);
export const control = z
    .object({
        action: z.enum(['live', 'sandbox', 'replay', 'stop', 'renew', 'reset']),
        generation: z.uuid().optional(),
        samples: samples.optional()
    })
    .strict();
export type PreviewSession = {
    automatic?: boolean;
    _id: string;
    project: string;
    generation: string;
    mode: 'live' | 'sandbox' | 'replay';
    expires: Date;
    requested: string;
    version: number;
    active?: string;
    rejected?: string;
    error?: string;
    updated?: Date;
    owner?: string;
    epoch?: number;
    waitingFor?: string[];
    delegated?: string[];
    until?: Date;
    sequence: number;
    checkpoint?: string;
    samples?: string;
    commands: string[];
    receipts: string[];
    outputs?: { wall: string; commit: string; value: string }[];
};
const sessions = collections.previewSessions;
export const valid = { $expr: { $gt: ['$expires', '$$NOW'] } };
const majority = { writeConcern: { w: 'majority' as const } };
export async function status(source: string) {
    const row = await sessions.findOne(
        { _id: source, ...valid },
        {
            projection: {
                mode: 1,
                automatic: 1,
                generation: 1,
                active: 1,
                requested: 1,
                rejected: 1,
                updated: 1,
                error: 1,
                waitingFor: 1,
                delegated: 1,
                sequence: 1
            }
        }
    );
    return row ?? { mode: 'off' };
}
export async function updateSession(
    source: string,
    body: z.infer<typeof control>,
    session?: ClientSession
) {
    const { action, generation } = body;
    const expires = new Date(Date.now() + 45000);
    if (action === 'renew') {
        const renewed = await sessions.updateOne(
            { _id: source, generation, ...valid },
            { $set: { expires } },
            majority
        );
        if (!renewed.matchedCount) throw new WorkspaceError('Preview expired', 409);
        return { ok: true };
    }
    const prior = await sessions.findOne({ _id: source }, { session });
    if (
        prior &&
        prior.expires > new Date() &&
        prior.generation !== generation &&
        !(
            prior.automatic &&
            !generation &&
            (action === 'replay' || action === 'live' || action === 'sandbox')
        )
    )
        throw new WorkspaceError('Preview changed. Refresh first.', 409);
    if (action === 'stop') {
        await sessions.deleteOne({ _id: source }, { session });
        return { ok: true };
    }
    const draft = await collections.draftPreviews.findOne({ _id: source }, { session });
    if (!draft?.hash || draft.error || draft.owner)
        throw new WorkspaceError('Wait for a working draft', 409);
    const mode = action === 'reset' ? prior?.mode : action;
    if (!mode) throw new WorkspaceError('No preview to reset', 409);
    const row: PreviewSession = {
        _id: source,
        project: source.split(':')[0],
        generation: randomUUID(),
        mode,
        expires,
        requested: draft.hash,
        version: draft.version,
        sequence: 0,
        commands: [],
        receipts: [],
        samples: action === 'reset' ? prior?.samples : JSON.stringify(body.samples ?? {})
    };
    await sessions.replaceOne({ _id: source }, row, { upsert: true, session });
    return { ok: true };
}
export async function previewCommand(
    source: string,
    hash: string,
    wall: string,
    entry: string,
    input: unknown,
    key?: unknown,
    generation?: string
) {
    if (key !== undefined && (typeof key !== 'string' || !key.length || key.length > 128))
        throw new WorkspaceError('Invalid command key');
    const message = JSON.stringify({ wall, entry, input });
    if (Buffer.byteLength(message) > 4096) throw new WorkspaceError('Command too large', 413);
    const receipt =
        key === undefined
            ? undefined
            : digest(JSON.stringify([wall, entry, key])) + ':' + digest(message);
    const filter = {
        _id: source,
        active: hash,
        'outputs.wall': wall,
        ...(generation !== undefined ? { generation } : {}),
        ...valid
    };
    const queued = await sessions.updateOne(
        {
            ...filter,
            'commands.31': { $exists: false },
            ...(receipt ? { receipts: { $not: new RegExp('^' + receipt.slice(0, 65)) } } : {})
        },
        {
            $push: {
                commands: message,
                ...(receipt ? { receipts: { $each: [receipt], $slice: -128 } } : {})
            }
        },
        majority
    );
    if (
        !queued.matchedCount &&
        (!receipt || !(await sessions.findOne({ ...filter, receipts: receipt })))
    )
        throw new WorkspaceError('Preview unavailable or command queue full', 409);
    return { queued: true };
}
export async function previewState(source: string, hash: string, wall: string) {
    const row = await sessions.findOne(
        { _id: source, active: hash, ...valid },
        { projection: { outputs: 1, sequence: 1, generation: 1, updated: 1 } }
    );
    const target = row?.outputs?.find((o) => o.wall === wall);
    return target && row
        ? {
              value: JSON.parse(target.value),
              sequence: row.sequence,
              generation: row.generation,
              updated: row.updated?.getTime()
          }
        : null;
}
