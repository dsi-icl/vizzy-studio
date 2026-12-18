# Bus Authentication and Scope Registration

For user roles and operational decisions see [Who can do what in Vizzy?](PERMISSIONS.md). This guide describes transport identity and registration for programmable Studio.

## Goals

1. Authenticate peer identity at transport level (session/device/portal token).
2. Keep peer authentication separate from editor scope registration.
3. Keep peer metadata stable across scope transitions.
4. Ensure gallery takeover requester identity is server-derived.

## Decision Summary

1. Device-capable peers (`wall`, `controller`, `gallery`) use challenge/proof auth.
2. `hello_challenge` is method-agnostic; server infers accepted proof type.
3. Controllers may authenticate via device signature or portal token (`_viz_t`).
4. Editor authentication uses server session from websocket request headers.
5. Editor `hello` only authenticates/registers transport identity; scope is set via `switch_scope`.
6. `leave_scope` clears editor scope only; it does not unregister the peer.
7. `switch_scope` goes through the shared websocket mutation rate-limit path.
8. `requesterName` is not client input; the server reads it from the account behind `authContext.user.email`.
9. Scope registration resolves project view and edit rights. The [bus policy](../apps/web/src/server/bus/bus.authz.ts) and action handlers govern operations on that scope.

## Auth Context Model

The [shared AuthContext type](../packages/db/src/documents.ts) describes the session, device and Portal identities. Portal context includes the wall and can carry the binding revision and expiry. See [Gallery grants and SDK calls](WORKSPACE_STAGING.md#gallery-grants-and-the-sdk).

Semantics:

1. `user` is session-derived identity for editor peers.
2. `device` represents validated device-signature identity.
3. `portal` represents validated controller portal-token identity.
4. Multiple subcontexts can coexist on the same peer (for example controller with both signature and token).

## Message Contract (Current)

1. `hello`
    - Editor: `{ type: 'hello', specimen: 'editor' }`
    - Wall/Controller/Gallery: specimen + routing fields + optional `devicePublicKey`
2. `hello_challenge`
    - `{ type: 'hello_challenge', nonce }`
3. `hello_auth`
    - `{ type: 'hello_auth', proof: { signature?, portalToken? } }`
    - At least one proof must be present.
4. `hello_authenticated`
    - Sent after successful authentication.
5. `auth_denied`
    - Current reason: `missing_session`
6. `switch_scope`
    - `{ type: 'switch_scope', projectId, commitId, slideId }`
7. `leave_scope`
    - Clears editor scope; peer remains connected and registered.

## End-to-End Flow

### 1) Client behavior (`apps/web/src/lib/busClient.ts`)

1. On open, `BusClient` sends `hello` based on auth kind.
2. For device-capable peers, it prepares device identity and public key when available.
3. On `hello_challenge`, it signs nonce (if key exists) and/or attaches controller portal token.
4. On `hello_authenticated`, it marks client `ready` and emits `onReady` callbacks.
5. Outbound messages are blocked until authenticated for authenticated peer kinds.

### 2) Server behavior (`apps/web/src/routes/bus.ts`)

1. `handleHello`
    - Editor:
        - resolves session from websocket headers via `auth.api.getSession`
        - if missing session: `auth_denied` + close
        - registers editor peer with `authContext.user.email` and no scope
        - sends `hello_authenticated`
    - Wall/Controller/Gallery:
        - stores pending challenge context
        - emits `hello_challenge`
2. `handleHelloAuth`
    - validates signature when provided
    - validates portal token when provided (controller only)
    - on success: `hello_authenticated` then `completeHelloRegistration`
3. `completeHelloRegistration`
    - registers peer with specimen-specific metadata and resolved `authContext`
    - sends initial hydrate/snapshots as appropriate
4. `handleSwitchScope` (editor only)
    - rate-limited
    - updates/creates editor scope via `registerEditorPeer` + `setEditorScope`
5. `leave_scope`
    - clears scope via `setEditorScope(entry, null)`
    - applies live-wall vacate cleanup when needed

### 3) State lifecycle (`apps/web/src/lib/busState.ts`)

1. Editor peer remains in `allEditors` for connection lifetime.
2. Editor scope indexing exists only while `meta.scope` exists.
3. `setEditorScope` updates indexes and cleanup timers correctly.
4. `resolveScopeId(editor)` returns `meta.scope?.scopeId ?? null`.

## Requester Identity Derivation

`request_bind_wall` override requests carry `requesterName` to the Gallery, computed server-side. Room devices never receive the requester's email:

1. Source of truth: the account name for `entry.meta.authContext.user.email`, left out when it is empty or looks like an email address
2. Client no longer sends requester identity in `hello` or `switch_scope`.

## Permission changes during a session

The [administration service](../apps/web/src/server/admin.ts) requests separate bus and Yjs permission refreshes for affected users. The [bus implementation](../apps/web/src/server/bus/bus.peers.ts) rechecks the editor session and project view and edit rights. Loss of view access closes the peer. Editing also depends on a mutable head. The [Yjs implementation](../apps/web/src/server/yjs/yjs.session.ts) refreshes its own document sessions.

A local refresh alone does not establish a cluster-wide completion time. Track live session changes and cross-gateway acceptance in the [review checklist](PERMISSIONS.md#review-before-merging-or-deploying).

The [earlier implementation notes and backlog](https://github.com/fguitton/data-observatories-driver/blob/3736f78c03873b0f09e94cc32c7d3e4e2e8066cc/docs/BUS_AUTH.md#unprocessed-todos) are retained with RC1. Some items have since been implemented.

## REST And ServerFn Device Signature Contract

Current canonical request signature payload for HTTP auth-context derivation (`apps/web/src/server/requestAuthContext.ts`):

1. `METHOD` (uppercased)
2. `PATHNAME`
3. canonical query string (sorted key/value pairs)
4. `TIMESTAMP` (epoch ms)
5. `NONCE`
6. optional `BODY_SHA256` (base64url)

Headers expected:

1. `x-vizzy-device-kind`
2. `x-vizzy-device-public-key`
3. `x-vizzy-device-timestamp`
4. `x-vizzy-device-nonce`
5. `x-vizzy-device-signature`
6. optional `x-vizzy-device-body-sha256`
7. optional `x-vizzy-device-wall-id`

Replay and freshness controls:

1. Nonce cache per public key (TTL)
2. Timestamp skew window enforcement
3. Signature verification against provided public key
4. DB lookup for enrolled device status

Client-side implementation surface:

1. Shared signer: `apps/web/src/lib/requestSigning.ts`
2. Shared fetch wrapper: `apps/web/src/lib/signedFetch.ts`
3. Device identity signing API: `apps/web/src/lib/deviceIdentity.ts` (`signPayload`)

Initial rollout wiring completed:

1. The `/api/proxy` route now derives auth context directly (outside TanStack pipeline).
2. Wall route frameability probe (`/api/proxy?check=1`) now uses `signedFetch(..., { deviceKind: 'wall' })`.
3. Gallery server function call `$issueControllerPortalToken` now injects signed fetch via server-fn `fetch` option.
