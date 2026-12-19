import { createFileRoute } from '@tanstack/react-router';
import { defineHooks, setWebSocketHooks } from 'crossws';

import { YCrossws } from '~/server/yjs/yjs.session';

const yc = new YCrossws();
process.__flushVizzyText = (commitId) => yc.flushText(commitId);
process.__YJS_EDITORS__ = () => yc.peers.size;

const hooks = defineHooks({
    async open(peer) {
        await yc.onOpen(peer);
    },
    async message(peer, message) {
        await yc.onMessage(peer, message);
    },
    async close(peer) {
        await yc.onClose(peer);
    }
});

process.__YJS_RECOMPUTE_AUTH_CONTEXT__ = async (input?: { email?: string }) => {
    return yc.recomputePeerAuthContexts(input ?? {});
};

export const Route = createFileRoute('/yjs/$')({
    server: {
        handlers: {
            GET: async ({ request }) => {
                // TanStack can rebuild the response before Nitro handles the upgrade.
                setWebSocketHooks(request, hooks);
                // HTTP fallback response: this endpoint is a websocket upgrade target.
                return Object.assign(
                    new Response('WebSocket upgrade is required.', { status: 426 }),
                    { crossws: hooks }
                );
            }
        }
    }
});
