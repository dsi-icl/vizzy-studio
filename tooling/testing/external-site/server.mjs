import { resolve } from 'node:path';

const fixturePath = resolve(import.meta.dir, 'index.html');
const fixtureHtml = await Bun.file(fixturePath).text();

Bun.serve({
    hostname: '0.0.0.0',
    port: 8080,
    fetch(request, server) {
        const { pathname } = new URL(request.url);
        if (pathname === '/health') return new Response('ok');
        const servePath = pathname.match(/^\/serve\/[a-f0-9]{24}\/(.+)$/);
        if (servePath) {
            const base = pathname.slice(0, pathname.length - servePath[1].length - 1);
            if (servePath[1] === 'bus') {
                return server.upgrade(request)
                    ? undefined
                    : new Response('WebSocket upgrade required', { status: 426 });
            }
            if (servePath[1] === 'assets/pilot.js') {
                return new Response("document.body.dataset.asset = 'loaded'", {
                    headers: { 'Content-Type': 'text/javascript' }
                });
            }
            if (servePath[1] === 'api/state') {
                return Response.json({ ok: true });
            }
            if (servePath[1] === 'screen' || servePath[1] === 'control') {
                return new Response(
                    `<!doctype html><title>Serve pilot ${servePath[1]}</title>
<body data-surface="${servePath[1]}"><div id="pilot">Serve pilot ${servePath[1]}</div>
<script src="${base}/assets/pilot.js" crossorigin="use-credentials"></script>
<script>
  try { localStorage.setItem('serve-pilot', 'unsafe'); document.body.dataset.opaque = 'false'; }
  catch { document.body.dataset.opaque = 'true'; }
  const session = new URL(location.href).searchParams.get('__vizzySession');
  const api = new URL('${base}/api/state', location.href);
  api.searchParams.set('__vizzySession', session);
  fetch(api, { credentials: 'include' }).then(r => r.json()).then(data => {
    document.body.dataset.api = String(data.ok);
  }).catch(() => { document.body.dataset.api = 'failed'; });
  const bus = new URL('${base}/bus', location.href);
  bus.searchParams.set('__vizzySession', session);
  bus.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(bus);
  socket.onmessage = event => { document.body.dataset.ws = event.data; socket.close(); };
  socket.onerror = () => { document.body.dataset.ws = 'failed'; };
</script></body>`,
                    {
                        headers: { 'Content-Type': 'text/html; charset=utf-8' }
                    }
                );
            }
        }
        if (pathname !== '/capture') return new Response('Not Found', { status: 404 });

        return new Response(fixtureHtml, {
            headers: {
                'Cache-Control': 'no-store',
                'Content-Security-Policy':
                    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
                'Content-Type': 'text/html; charset=utf-8',
                'X-Frame-Options': 'DENY',
                'X-Harness-Fixture': 'external-web-capture'
            }
        });
    },
    websocket: {
        open(socket) {
            socket.send('ready');
        },
        message() {}
    }
});

console.log('[external-site] deterministic capture fixture listening on :8080');
