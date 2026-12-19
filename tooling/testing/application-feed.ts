import type { ServerWebSocket } from 'bun';

// A loopback TLS feed for the application rehearsal: one JSON message every half second.
const timers = new Map<ServerWebSocket<unknown>, ReturnType<typeof setInterval>>();
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls: { cert: Bun.file(process.env.FEED_CERT!), key: Bun.file(process.env.FEED_KEY!) },
    fetch(request, server) {
        return server.upgrade(request)
            ? undefined
            : new Response('Upgrade required', { status: 426 });
    },
    websocket: {
        open(socket) {
            let tick = 0;
            timers.set(
                socket,
                setInterval(() => socket.send(JSON.stringify({ tick: ++tick })), 500)
            );
        },
        close(socket) {
            clearInterval(timers.get(socket));
            timers.delete(socket);
        },
        message() {}
    }
});
console.log(server.port);
