# Custom demo proxy integration

This branch consolidates PR #162 and PR #163. It keeps #162's project
`customPort`, `customHost`, `customStripPrefix`, and `/serve/<projectId>/` proxy,
and brings in #163's admin previews and launch flow. No second browser hostname
or per-project JSON environment mapping is required.

## Routing and access

Use the same public FQDN in `VITE_BASE_URL` for Vizzy and custom demos. Route
`/serve/*` to the Vizzy app on that host, preserving path, query, `Host`, and
WebSocket upgrades. Production requires HTTPS. The local production-mode test
uses the HTTPS proxy in `docker-compose.serve-pilot.yml`.

Set `DEMOS_HOSTS` to the comma-separated allowlist of upstream hosts. Configure
`customHost` on each custom project to one of those hosts and `customPort` to its
port. Set `customStripPrefix` when the demo process expects `/screen` and
`/assets/...` at its own root; otherwise it receives `/serve/<projectId>/screen`
and `/serve/<projectId>/assets/...`. Demo upstreams should only be reachable
through the gateway.

An authenticated ServerFn checks the wall or Gallery device identity and current
wall binding, or the signed-in admin identity for a preview. Its response directly
sets an HttpOnly, Secure, SameSite=None signed cookie at
`Path=/serve/<projectId>` and returns the final `/screen` or `/control` URL.
There is no launch ticket, MongoDB ticket write, or `/_launch` redirect. Wall
tiles on one binding share a route ID; the controller gets a separate route ID.
Admin previews use a random route ID. Each route has its own cookie name, so
simultaneous screen and controller launches cannot overwrite one another.
`__vizzySession` in the entry URL selects a grant; its cookie is still required.
The gateway removes the selector before forwarding a request upstream. Existing
signed cookies containing several grants remain readable during the transition.

Wall and controller cookies have a two-hour lifetime from each issue or renewal.
The wall and Gallery call `/_keepalive` every minute to renew a live grant; a
failed refresh starts a new authorization request. Each private HTTP request and
WebSocket handshake also checks the current wall binding. Admin previews expire
after 15 minutes and are not renewed. Signed cookies survive a web process restart. A wall
reconnect restores its binding from the wall record and obtains a new launch.
Each bind has a random generation that invalidates grants from an earlier bind.
The Gallery waits for the server's matching wall-binding event before requesting
a custom controller launch, so it cannot launch against the binding being replaced.

### Public demo paths

Every custom project has a public namespace at `/serve/<projectId>/public`.
Requests to that path and its descendants do not require `__vizzySession` or a
Serve cookie. There is no project setting or gateway route
allowlist for this namespace. Vizzy still requires a configured custom project,
an allowed upstream host, and an allowed request origin. It strips browser
cookies and authorization headers before forwarding and marks the request with
`X-Vizzy-Surface: public` and `X-Vizzy-Public-Base: /serve/<projectId>/public`.

Vizzy preserves `/public` when forwarding the request. A demo must implement
its own `/public/...` routes; this namespace never aliases the private
`/control` or `/screen` routes. A public mini controller must generate its QR
URL inside this namespace and load its assets, API requests, and WebSocket
connection through the same namespace. Vizzy does not validate a demo's invitation token or
authorize its control messages. Public WebSocket connections do not receive a
Vizzy serve grant, so the demo must enforce its own permissions and expiry.
Public redirects remain below `/serve/<projectId>/public`.

## Same-host script isolation

Vizzy keeps the wall and custom controller iframes in an opaque origin with
`sandbox="allow-scripts allow-forms allow-same-site-none-cookies"`. Every proxied
response also carries the same CSP `sandbox` policy, which protects direct admin
preview tabs and other document types. Chromium's extra token keeps the demo
cookie available when third-party cookies are blocked; browsers that do not
support the token ignore it. Browser cookie blocking policies still require a
deployment pilot. Demo scripts cannot read Vizzy's `localStorage`, including
`vizzy.device.identity.v1`, or access the parent document. Do not add
`allow-same-origin` to either sandbox.

For a demo that places another HTML page inside its screen iframe, copy the
`__vizzySession` selector into that inner iframe's URL. The gateway keeps the
CSP sandbox on the inner page but omits `frame-ancestors 'self'` for a
session-bound `.html` iframe request. Its parent has an opaque origin, so
`'self'` would otherwise block the nested page. Entry pages, direct document
loads, and non-HTML responses keep the framing restriction.

An opaque document's asset, fetch, and WebSocket requests appear cross-site to
the browser despite sharing Vizzy's FQDN. The path-scoped demo cookie therefore
uses `SameSite=None; Secure`. Vizzy's main auth cookies stay separate; the proxy
strips all browser cookies and authorization headers before contacting the demo
process. Private `/serve/*` paths accept `Origin: null` only with a valid signed
demo grant. Dynamic private opaque-origin requests must also carry the entry page's
`__vizzySession` selector. The gateway allows credentialed `Origin: null` CORS
for those requests, static `/assets/` or `/_next/static/` subresources, and
requests below a project's `/public` namespace. Requests to Vizzy's `/api/*`
remain outside that CORS policy.

## Demo rebuild contract

Build each demo with its browser base path fixed to `/serve/<projectId>/`; for
example, use that value for Vite's `base`. Static asset tags can use that path
directly, but module scripts, module preloads, and stylesheets need
`crossorigin="use-credentials"` on their generated HTML tags. Vite emits
`crossorigin` without that value by default, which omits the demo cookie from
opaque-origin requests and makes protected assets return 403. Fonts requested
by CSS also omit cookies; bundle them inline (for example, as data URLs) rather
than as separate protected files. For dynamic HTTP API calls, copy
`__vizzySession` from the entry URL
into the URL and set `credentials: 'include'`:

```js
const session = new URL(location.href).searchParams.get('__vizzySession');
const url = new URL(`/serve/${projectId}/api/state`, location.href);
url.searchParams.set('__vizzySession', session);
const response = await fetch(url, { credentials: 'include' });
```

WebSocket URLs also need the selector. HTML forms need it in their action URL.
The gateway accepts JSON request preflights with `Content-Type`; custom request
headers are not passed to the upstream demo. Root-relative calls to Vizzy's
`/api/*` are not part of the demo proxy and will fail from the opaque origin.

Check each rebuilt demo in a browser for document, assets, HTTP API, WebSocket,
redirects, controller, wall, and admin preview before switching traffic. The
proxy's CSP permits inline demo scripts and styles while sandboxing documents.

## Verification

### Staging proxy capacity check

The Web container starts Bun with `BUN_CONFIG_MAX_HTTP_REQUESTS=512` unless the
deployment sets another value. Bun's default is 256 simultaneous outbound
`fetch` requests. On a 64-node wall, old long-poll requests and new demo assets
can overlap. The limit is configurable: set it to `256` to repeat the baseline
without changing the image.

The proxy also forwards client cancellation to the upstream fetch. When a wall
navigates away, its pending Socket.IO poll should end promptly and log
`errorCode: client-aborted` with internal status `499`; these cancellations
are expected and do not generate an upstream failure audit or a 502.
Serve requests get a 65-second Bun idle timeout so the 30-second proxy timeout
and 55-second Socket.IO polling timeout can complete. Concurrent reads of the
same project are coalesced only while they are in flight; later requests still
see project edits.

For a comparable wall switch, inspect `[ServeTiming]` samples for one trace ID.
`proxy-upstream` includes the time Bun may spend waiting for a fetch slot and
records `serveFetchesAtStart` and `serveFetchesAtHeaders`. These counters cover
Serve requests waiting for response headers in this Web process, not every
outbound request or body stream. Compare screen p95, `iframe-load` p95, 502s,
and container resource use at 256 and 512 before increasing the limit again.
If slow screens persist while the direct upstream stays fast, check whether
old `socket-io-polling` requests remain pending after each wall switch.

`[ServeTimingSummary]` separates `completed`, `canceled`, and `failed`
`proxy-upstream` requests; a canceled wall navigation must not inflate the
completed screen p95. Screen and control entry documents use fresh upstream TCP
connections by default. Control document GETs use a separate Node HTTP transport
so screen fetch traffic cannot hold their connection slots. Set
`SERVE_ENTRY_FRESH_CONNECTION=0` to restore pooled screen connections without a
rebuild (`SERVE_SCREEN_FRESH_CONNECTION` remains a fallback). The per-request log
includes `freshConnection` and `transport`. `[ServeRuntime]` reports Web event
loop stalls over 500 ms.
If a slow proxy request coincides with no such stall and low Serve in-flight
counts, inspect that request's upstream connection and response path next.

Run `bun test tooling/testing/serve-merge-smoke.test.ts
tooling/testing/serve-direct-grant.test.ts
apps/web/src/server/serveCookie.test.ts apps/web/src/server/serveControlHttp.test.ts
apps/web/src/lib/coalesceInFlight.test.ts apps/web/src/lib/galleryBindAck.test.ts
apps/web/tests/unit/iframeSandbox.test.ts`.

For a local browser pilot, use the HTTPS test proxy:

```sh
COMPOSE_PROJECT_NAME=vizzy_serve_pilot docker compose -f docker-compose.test.yml -f docker-compose.serve-pilot.yml up -d --build
NODE_TLS_REJECT_UNAUTHORIZED=0 TEST_BASE_URL=https://localhost:3871 VITE_BASE_URL=https://localhost:3871 COMPOSE_PROJECT_NAME=vizzy_serve_pilot bun run test:harness:prepare
TEST_BASE_URL=https://localhost:3871 bun run test:e2e apps/web/tests/e2e/serve-gateway.spec.ts --project=chromium --project=webkit-smoke
SERVE_PILOT_RESTART=1 COMPOSE_PROJECT_NAME=vizzy_serve_pilot TEST_BASE_URL=https://localhost:3871 bun run test:e2e apps/web/tests/e2e/serve-gateway.spec.ts --project=chromium --grep 'restores a wall'
```

The proxy uses a local certificate; the test accepts that certificate only in
the harness. The browser test covers wall, controller, both admin previews,
static assets, API, WebSocket, and sandboxed storage on an HTTPS production
build. The restart test keeps MongoDB and the proxy running while it restarts
the Web process, then checks wall and Gallery recovery and the existing signed
admin preview. Chromium and WebKit passed locally on 30 November 2026. Firefox
could not start on the macOS test host but passed the same test in the official
Playwright Linux container.

Before switching production traffic, rebuild each real demo for its
`/serve/<projectId>/` base and test it on staging with the actual load balancer.
Check all four surfaces in every supported browser, then restart the Vizzy web
process and reconnect the wall and Gallery to check grant renewal and binding
recovery. Keep the existing route available until those checks pass; monitor 403s,
502s, and Serve timing during the switch.
