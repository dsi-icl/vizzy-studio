import type { Collection } from 'mongodb';

import type { Member } from './registry';

/**
 * Where a maintenance run that rewrites stored commits holds editing. While the one hold exists,
 * every gateway refuses new editor sessions (bus and Yjs), and a read that fails counts as held.
 */
export const EDITING_HOLDS = 'vizzyEditingHolds';
export interface EditingHold {
    _id: 'editing';
    reason: string;
    since?: Date;
}
const majority = { writeConcern: { w: 'majority' as const } };
const HOLD = 'editing' as const;

/**
 * Whether editing is held. A gateway asks this after it has registered a new editor session, so
 * the session is either counted by the heartbeat the run waits for or sees the hold and closes.
 */
export async function editingHeld(holds: Pick<Collection<EditingHold>, 'findOne'>) {
    try {
        return !!(await holds.findOne(
            { _id: HOLD },
            { projection: { _id: 1 }, readConcern: { level: 'majority' } }
        ));
    } catch (error) {
        console.warn('[Editing] Could not read the editing hold, refusing the session', error);
        return true;
    }
}

/**
 * Holds editing for a maintenance run, then waits until every live gateway has sent a heartbeat
 * after the hold began. It refuses, releasing the hold, when another run holds it, when a gateway
 * reports an open editor or cannot count its editors, or when a gateway does not report in time.
 */
export async function holdEditing(
    db: { members: Collection<Member>; holds: Collection<EditingHold> },
    reason: string,
    { timeoutMs = 15_000, pollMs = 250 } = {}
) {
    try {
        await db.holds.insertOne({ _id: HOLD, reason }, majority);
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        const other = await db.holds.findOne({ _id: HOLD });
        throw Error('Editing is already held by ' + (other?.reason ?? 'another run') + '.');
    }
    const release = async () => {
        await db.holds.deleteOne({ _id: HOLD, reason }, majority);
    };
    try {
        const held = await db.holds.findOneAndUpdate(
            { _id: HOLD, reason },
            [{ $set: { since: '$$NOW' } }],
            { ...majority, returnDocument: 'after' }
        );
        const since = held!.since!;
        const deadline = Date.now() + timeoutMs;
        for (;;) {
            const live = await db.members
                .find(
                    { $expr: { $gt: ['$expires', '$$NOW'] } },
                    { readConcern: { level: 'majority' } }
                )
                .toArray();
            const open = live.filter((m) => m.seen > since && m.metrics?.editors !== 0);
            if (open.length)
                throw Error(
                    'Editors are open: ' +
                        open
                            .map((m) =>
                                typeof m.metrics?.editors === 'number'
                                    ? m.node + ' (' + m.metrics.editors + ')'
                                    : m.node + ' (cannot count its editors)'
                            )
                            .join(', ') +
                        '. Close them and run it again.'
                );
            const waiting = live.filter((m) => m.seen <= since);
            if (!waiting.length) return { since, release };
            if (Date.now() > deadline)
                throw Error(
                    'No heartbeat since editing was held from ' +
                        waiting.map((m) => m.node).join(', ') +
                        '.'
                );
            await new Promise((resolve) => setTimeout(resolve, pollMs));
        }
    } catch (error) {
        await release();
        throw error;
    }
}
