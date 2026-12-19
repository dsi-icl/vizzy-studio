import * as awareness from 'y-protocols/awareness';
import * as Y from 'yjs';

import { getCluster } from '~/server/cluster/access';
import type { Relay } from '~/server/cluster/protocol';

import type { SharedDoc } from './yjs.doc';

export const replicated = Symbol('replicated');
const documents = new Map<string, SharedDoc>();

// Forward only updates for documents opened here. Seeding and replay happen
// before attachment or with an explicit origin and never echo into the mesh.
export function attachYjs(doc: SharedDoc) {
    documents.set(doc.name, doc);
    const send = (bytes: Uint8Array, isAwareness: boolean) => {
        if (doc.version)
            getCluster()?.relay({
                kind: 'yjs',
                name: doc.name,
                incarnation: doc.version.id,
                awareness: isAwareness,
                bytes: Buffer.from(bytes).toString('base64')
            });
    };
    doc.on('update', (update, origin) => {
        if (origin !== replicated) send(update, false);
    });
    doc.awareness.on(
        'update',
        (
            { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
            origin: unknown
        ) => {
            if (origin !== replicated)
                send(
                    awareness.encodeAwarenessUpdate(doc.awareness, [
                        ...added,
                        ...updated,
                        ...removed
                    ]),
                    true
                );
        }
    );
    doc.once('destroy', () => {
        if (documents.get(doc.name) === doc) documents.delete(doc.name);
    });
}

export function receiveYjs(event: Extract<Relay, { kind: 'yjs' }>) {
    const doc = documents.get(event.name);
    if (doc?.version?.id !== event.incarnation) return;
    const bytes = Buffer.from(event.bytes, 'base64');
    if (event.awareness) awareness.applyAwarenessUpdate(doc.awareness, bytes, replicated);
    else Y.applyUpdate(doc, bytes, replicated);
}
