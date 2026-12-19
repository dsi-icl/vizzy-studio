import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import type { Peer } from 'crossws';

import { z } from '~/lib/zod';

import {
    pingWalls,
    WALL_ID_LENGTH,
    WALL_PRESENCE_WALLS,
    wallPresence,
    type WallPresence
} from './presence';
import { relaySchema, type Relay, type Presence, type BusHooks } from './protocol';
import type { Member } from './registry';
import { createPeerTiles } from './tiles';

const id = z.uuid();
const runtimeFrame = z.object({ type: z.literal('workspace'), body: z.string().max(512000) });
const frame = z.discriminatedUnion('type', [
    runtimeFrame,
    z.object({
        type: z.literal('tiles'),
        ids: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(128)
    }),
    z.object({ type: z.literal('relay'), event: relaySchema }),
    z.object({ type: z.literal('hello'), boot: id, nonce: id }),
    z.object({ type: z.literal('proof'), mac: z.string().length(64) }),
    z.object({
        type: z.literal('ping'),
        workspace: z.boolean().optional(),
        stamp: z.number(),
        editors: z.array(z.string()),
        galleries: z.array(z.string()),
        walls: z
            .array(z.tuple([z.string().max(WALL_ID_LENGTH), wallPresence]))
            .max(WALL_PRESENCE_WALLS),
        wallsTruncated: z.boolean()
    }),
    z.object({ type: z.literal('pong'), stamp: z.number() }),
    z.object({ type: z.literal('projects_changed'), projectId: z.string().max(256).optional() })
]);

type Socket = Pick<Peer, 'close' | 'send'> | WebSocket;
type Link = {
    workspace?: boolean;
    socket: Socket;
    nonce: string;
    boot?: string;
    remoteNonce?: string;
    lastSeen: number;
    rtt?: number;
    presence?: Presence;
    walls: Map<string, WallPresence>;
    wallsTruncated?: boolean;
};

export async function openMesh(options: {
    boot: string;
    secret: string;
    host: string;
    port: number;
    timeout: number;
    bus?: BusHooks;
    tileNamespace?: string;
    changed: (projectId?: string) => void;
}) {
    const { boot, secret, timeout } = options;
    const connections = new Map<Socket, Link>();
    let receiver: ((body: string, remote: string) => void) | undefined;
    const peers = new Map<string, Link>();
    const dialing = new Map<string, WebSocket>();
    let members = new Set<string>();
    let stopped = false;

    const endpoints = new Map<string, string>();
    const tiles = options.tileNamespace
        ? createPeerTiles({
              boot,
              secret,
              namespace: options.tileNamespace,
              endpoint: (id) => (peers.has(id) ? endpoints.get(id) : undefined),
              announce(ids, to) {
                  for (const [id, link] of peers) {
                      if (to && to !== id) continue;
                      const socket =
                          'bufferedAmount' in link.socket
                              ? link.socket
                              : (link.socket as Peer).websocket;
                      if ((socket?.bufferedAmount ?? 0) < 256 * 1024)
                          send(link.socket, { type: 'tiles', ids });
                  }
              }
          })
        : undefined;
    function disconnect(socket: Socket) {
        const link = connections.get(socket);
        if (link?.boot && peers.get(link.boot) === link) peers.delete(link.boot);
        connections.delete(socket);
    }
    function drop(socket: Socket) {
        disconnect(socket);
        socket.close();
    }
    function send(socket: Socket, data: z.infer<typeof frame>) {
        try {
            socket.send(JSON.stringify(data));
        } catch {
            drop(socket);
        }
    }
    function connect(socket: Socket, expected?: string) {
        if (stopped) {
            socket.close();
            return;
        }
        const link: Link = {
            socket,
            boot: expected,
            nonce: randomUUID(),
            lastSeen: performance.now(),
            walls: new Map()
        };
        connections.set(socket, link);
        send(socket, { type: 'hello', boot, nonce: link.nonce });
    }

    // Both endpoints prove knowledge of the deployment key using fresh challenges.
    function proof(sender: string, receiver: string, nonce: string, challenge: string) {
        return createHmac('sha256', secret)
            .update(JSON.stringify(['vizzy-peer-v1', sender, receiver, nonce, challenge]))
            .digest();
    }
    function receive(socket: Socket, raw: string) {
        const link = connections.get(socket);
        if (
            !link ||
            raw.length > (link?.boot && peers.get(link.boot) === link ? 24 * 1024 * 1024 : 4096)
        )
            return drop(socket);
        let message: z.infer<typeof frame>;
        try {
            message = frame.parse(JSON.parse(raw));
        } catch {
            return drop(socket);
        }
        if (message.type === 'hello') {
            const remote = message.boot;
            if (
                link.remoteNonce ||
                !members.has(remote) ||
                (link.boot ? remote !== link.boot : remote >= boot)
            )
                return drop(socket);
            link.boot = remote;
            link.remoteNonce = message.nonce;
            return send(socket, {
                type: 'proof',
                mac: proof(boot, remote, link.nonce, message.nonce).toString('hex')
            });
        }
        const remote = link.boot;
        if (!remote || !link.remoteNonce || !members.has(remote)) return drop(socket);
        if (message.type === 'proof') {
            const mac = Buffer.from(message.mac, 'hex');
            const expected = proof(remote, boot, link.remoteNonce, link.nonce);
            if (
                mac.length !== expected.length ||
                !timingSafeEqual(mac, expected) ||
                peers.has(remote)
            )
                return drop(socket);
            peers.set(remote, link);
            return;
        }
        if (peers.get(remote) !== link) return drop(socket);
        link.lastSeen = performance.now();
        if (message.type === 'ping') {
            link.workspace = message.workspace;
            const initial = !link.presence;
            link.walls = new Map(message.walls);
            link.wallsTruncated = message.wallsTruncated;
            link.presence = { editors: message.editors, galleries: message.galleries };
            if (initial) {
                options.bus?.ready(remote);
                tiles?.ready(remote);
            }
            send(socket, { type: 'pong', stamp: message.stamp });
        } else if (message.type === 'pong') {
            link.rtt = Math.round(performance.now() - message.stamp);
        } else if (message.type === 'tiles') tiles?.learn(remote, message.ids);
        else if (message.type === 'workspace') receiver?.(message.body, remote);
        else if (message.type === 'relay') options.bus?.receive(message.event, remote);
        else options.changed(message.projectId);
    }

    // Select explicitly: production runs Bun, Vite development can run on Node.
    const { serve } =
        typeof Bun === 'undefined'
            ? await import('crossws/server/node')
            : await import('crossws/server/bun');
    const server = serve({
        hostname: options.host,
        port: options.port,
        silent: true,
        gracefulShutdown: false,
        fetch: (request) => tiles?.serve(request) ?? new Response(null, { status: 404 }),
        websocket: {
            open(peer) {
                connect(peer);
            },
            message(peer, msg) {
                receive(peer, msg.text());
            },
            close(peer) {
                disconnect(peer);
            },
            error(peer) {
                if (peer) drop(peer);
            }
        }
    });
    await server.ready();
    function dial(member: Member) {
        const remote = member._id;
        const socket = new WebSocket(member.endpoint);
        dialing.set(remote, socket);
        const timer = setTimeout(() => socket.close(), timeout);
        socket.onopen = () => {
            clearTimeout(timer);
            dialing.delete(remote);
            connect(socket, remote);
        };
        socket.onmessage = (e) => receive(socket, String(e.data));
        socket.onerror = () => socket.close();
        socket.onclose = () => {
            clearTimeout(timer);
            if (dialing.get(remote) === socket) dialing.delete(remote);
            disconnect(socket);
        };
    }
    return {
        port: Number(new URL(server.url!).port),
        peers,
        tiles,
        sync(active: Member[], walls: Map<string, WallPresence>) {
            if (stopped) return;
            members = new Set(active.map((m) => m._id));
            endpoints.clear();
            for (const m of active) endpoints.set(m._id, m.endpoint);
            const now = performance.now();
            for (const link of connections.values()) {
                if (now - link.lastSeen > timeout || (link.boot && !members.has(link.boot)))
                    drop(link.socket);
            }
            for (const member of active) {
                if (boot >= member._id || peers.has(member._id) || dialing.has(member._id))
                    continue;
                if (!Array.from(connections.values()).some((l) => l.boot === member._id))
                    dial(member);
            }
            const presence = options.bus?.presence() ?? { editors: [], galleries: [] };
            const reported = pingWalls(walls);
            for (const link of peers.values())
                send(link.socket, {
                    type: 'ping',
                    workspace: true,
                    stamp: now,
                    walls: reported.walls,
                    wallsTruncated: reported.truncated,
                    ...presence
                });
        },
        workspace: {
            listen(fn?: typeof receiver) {
                receiver = fn;
            },
            send(body: string, to?: string) {
                if (body.length > 512000) return false;
                let sent = false;
                for (const [key, link] of peers) {
                    if (!link.workspace || (to && key !== to)) continue;
                    const socket =
                        'bufferedAmount' in link.socket
                            ? link.socket
                            : (link.socket as Peer).websocket;
                    if ((socket?.bufferedAmount ?? 0) > 1024 * 1024) continue;
                    send(link.socket, { type: 'workspace', body });
                    sent = true;
                }
                return sent;
            }
        },
        relay(event: Relay, to?: string) {
            for (const [key, link] of peers) {
                if (to && key !== to) continue;
                if (event.kind === 'motion') {
                    const socket =
                        'bufferedAmount' in link.socket
                            ? link.socket
                            : (link.socket as Peer).websocket;
                    if ((socket?.bufferedAmount ?? 0) > 512 * 1024) continue;
                }
                send(link.socket, { type: 'relay', event });
            }
        },
        changed(projectId?: string) {
            for (const link of peers.values())
                send(link.socket, { type: 'projects_changed', projectId });
        },
        async close() {
            stopped = true;
            tiles?.close();
            for (const socket of dialing.values()) socket.close();
            for (const socket of connections.keys()) drop(socket);
            await server.close(true);
        }
    };
}
