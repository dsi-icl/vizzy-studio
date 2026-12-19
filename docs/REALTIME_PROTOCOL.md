# Realtime Protocol

## Purpose

This document defines the realtime protocol currently implemented by:

- `/bus` transport in `apps/web/src/routes/bus.ts`
- `/yjs/$` co-bus transport in `apps/web/src/routes/yjs.$.ts`

Primary schema source-of-truth is `apps/web/src/lib/types.ts` (`HelloSchema`, `GSMessageSchema`).

## Transport Endpoints

- `/bus` (JSON + binary)
- `/yjs/<docName>` (Yjs binary sync/awareness)

## Client Roles

- `editor`
- `wall`
- `controller`
- `gallery`

## `/bus` Handshake Protocol

All sockets receive `server_hello` first:

- `server_hello` (S->C): `{ type:'server_hello', commit, builtAt }`

All authenticated clients then use the hello flow:

1. client sends `hello`
2. server sends `hello_challenge` (non-editor roles)
3. client sends `hello_auth` proof
4. server sends `hello_authenticated` or closes / `auth_denied`

### `hello` payloads

- editor: `{ type:'hello', specimen:'editor' }`
- wall: `{ type:'hello', specimen:'wall', wallId, col, row, devicePublicKey? }`
- controller: `{ type:'hello', specimen:'controller', wallId, devicePublicKey? }`
- gallery: `{ type:'hello', specimen:'gallery', wallId?, devicePublicKey? }`

### Auth payloads

- `hello_challenge` (S->C): `{ type:'hello_challenge', nonce }`
- `hello_auth` (C->S):
    - `proof.signature?` (device challenge signature)
    - `proof.portalToken?` (controller-only fallback)
    - at least one proof field is required
- `hello_authenticated` (S->C)
- `auth_denied` (S->C): `{ type:'auth_denied', reason?: 'missing_session' }`
- `device_enrollment` (S->C): `{ type:'device_enrollment', id }` (for pending devices)

### Post-handshake scope join

Editors join content scope after auth using:

- `switch_scope` (C->S): `{ projectId, commitId, slideId }`

Editors may also leave scope explicitly:

- `leave_scope` (C->S)

## Core JSON Message Families (`/bus`)

### Scope hydration and layer lifecycle

- `rehydrate_please` (C->S)
- `hydrate` (S->C)
- `upsert_layer` (bi-directional via server routing)
- `delete_layer` (bi-directional via server routing)
- `seed_scope` (editor -> server)
- `clear_stage` (editor -> server)

### Wall binding and control

- `bind_wall` (controllers and the wall's own Gallery; carries a `requestId`)
- `bind_wall_result` (to the sender of one `bind_wall`: `ok`, and a `reason` when nothing changed: `not_allowed`, `signage_owned`, `unknown_wall`, `invalid_slide`, `invalid_commit`, `invalid_stage`, `stale_binding`, `layout_mismatch` or `bind_failed`)
- `request_bind_wall` (editor takeover-aware flow)
- `bind_override_pending` (to the requester: the room was asked; `remainingMs`, the time left when sent)
- `withdraw_bind_request` (requester's _Cancel_; only its own connection may withdraw)
- `unbind_wall`
- `wall_binding_status` (editor/controller-facing)
- `wall_node_count` (editor-facing)
- `wall_binding_changed` (gallery-facing)
- `wall_unbound` (gallery-facing)

### Gallery protocol

Gallery clients receive and act on:

- `gallery_state` (snapshot of walls + published projects)
- `wall_binding_changed` (incremental binding update)
- `wall_unbound` (explicit unbind notification)
- `projects_changed` (published project list changed)
- `bind_override_requested` (editor takeover request)
- `bind_override_result` (final override decision/result)
- `bind_wall_result` (why its own Show on wall changed nothing; the Gallery reads "Nothing changed, because …")

Gallery clients can send:

- `bind_override_decision` (`allow: true|false`)
- `unbind_wall`
- `bind_wall` (gallery-sourced binding; refused with `layout_mismatch` when the wall has a layout the presentation does not match)

### Playback

- `video_play`
- `video_pause`
- `video_seek`
- `video_sync`

### Stage persistence

- `stage_dirty`
- `stage_save`
- `stage_save_response`

### Slides and assets

- `update_slides`
- `slides_updated`
- `asset_added`
- `processing_progress`

### System/utility

- `reboot`
- legacy JSON `ping` / `pong` schema entries remain in `GSMessageSchema` (clock sync is binary in runtime)

## Binding Override Flow (Editor vs Gallery)

`requiresRoomApproval` decides the route ([bus piping §8.2](BUS_PIPING.md)).

1. editor sends `request_bind_wall`; a Gallery sends `bind_wall`
2. a direct route binds immediately and returns `bind_override_result` (Studio; `reason:'no_gallery'` when no Gallery of the wall is in the room, otherwise `'not_required'`) or `bind_wall_result` (Gallery)
3. a room route sends `bind_override_requested` (`remainingMs`, `source: live|gallery`) to the wall's other Gallery peers
4. server sends the requester `bind_override_pending` with the request's `remainingMs` and `approver` (`room`, fixed 20 s; or `operator` for a signage wall, 30 minutes, with `loopName`); the countdown is that time left, counted from the message's arrival on the device's own clock, so clock skew changes nothing
5. a Gallery sends `bind_override_decision`, an operator decides in Operations, the requester sends `withdraw_bind_request` (_Cancel_), or the request lapses
6. server responds with `bind_override_result` (`approved|denied|timeout|withdrawn|invalid|unknown_wall`) to the requester and, for room requests, to every gallery of the wall on every gateway; `withdrawn` and `timeout` remove the gallery's prompt without a notice. A requester that disconnects, or a newer request for the same wall, withdraws the older request

## Origin Semantics for `upsert_layer`

- `editor:*` -> persistent scope update + scope fanout
- `controller:add_line_layer` -> transient wall-local overlay path (no DB persistence)
- `yjs:sync` -> Yjs bridge text-layer update

## Binary Protocol (`/bus`)

All numeric fields are little-endian.

Opcodes:

- `0x05` `SPATIAL_MOVE`
- `0x08` `CLOCK_PING`
- `0x09` `CLOCK_PONG`
- `0x15` `VIDEO_SYNC`

Reserved for future binary migrations:

- `0x10` `UPSERT_LAYER`
- `0x11` `DELETE_LAYER`
- `0x12` `VIDEO_PLAY`
- `0x13` `VIDEO_PAUSE`
- `0x14` `VIDEO_SEEK`

### `CLOCK_PING` / `CLOCK_PONG`

- `CLOCK_PING` frame: `opcode(u8) + t0(f64)`
- `CLOCK_PONG` frame: `opcode(u8) + t0(f64) + t1(f64) + t2(f64)`
- clients estimate offset/RTT from returned times

### `SPATIAL_MOVE` frame

- header: `opcode(u8) + count(u16)`
- repeated entry (`30` bytes each):
    - `numericId(u16)`
    - `cx(f32)`
    - `cy(f32)`
    - `width(f32)`
    - `height(f32)`
    - `scaleX(f32)`
    - `scaleY(f32)`
    - `rotation(f32)`

### `VIDEO_SYNC` frame

- header: `opcode(u8) + count(u16)`
- repeated entry (`19` bytes each):
    - `numericId(u16)`
    - `status(u8)` (`1=playing`, `0=paused`)
    - `anchorMediaTime(f64)`
    - `anchorServerTime(f64)`

## `/yjs` Co-Bus Protocol

Yjs route is `apps/web/src/routes/yjs.$.ts` and is handled by `YCrossws`.

Underlying protocol message types:

- sync (`messageSync = 0`)
- awareness (`messageAwareness = 1`)

Document identity format:

- `${projectId}_${commitId}_${slideId}_${layerId}`

Lifecycle:

1. peer opens `/yjs/<docName>`
2. sync step1 + awareness fanout
3. dirty docs flush every `SYNC_INTERVAL_MS` (`1000ms`)
4. persisted to `ydocs`
5. converted to HTML and bridged to `/bus` through `process.__YJS_UPSERT_LAYER__`

## Authorization and Rate Limits (Summary)

- message auth is enforced in `isWsMessageAuthorized(...)`
- handshake rate-limited by IP (`hello`, `hello_auth`)
- mutation messages use per-peer rate limiting and strike tracking
- binary `SPATIAL_MOVE` checks sender role/permissions before relay

## Compatibility Guidance

1. Prefer additive schema changes (new optional fields/messages).
2. Keep binary opcode semantics stable once deployed.
3. If behavior changes, update this document and `docs/BUS_PIPING.md` together.
4. Validate protocol changes against `GSMessageSchema` and `HelloSchema` in the same PR.

## Presentation collaboration (mesh protocol 5)

The existing editor bus terminates at the gateway. Zustand sends the changed fields on layer upserts. Each gateway holds a Yjs document for each loaded mutable slide, keyed by project, commit and slide. The gateway projects the result to existing layer messages. Screens and controllers keep their current protocol. Binary motion remains a preview. Playback uses its own clock, including during screen recovery.

- **9A** Schema 1 seeds legacy layers in deterministic order. Numeric IDs still address binary packets. The identity map distinguishes replacements for undo. A compressed update and layer fingerprint live on the mutable commit. Embedded checkpoints share MongoDB's document size limit with slide data. Measure headroom on large projects.
- **9B** The editor sends field intent through upsert_layer. Config properties merge separately. Composite resources are atomic. Concurrent writes to one field resolve through Yjs ordering. The transform_history command now handles canvas edits and checks the affected values before undo or redo. Rich text retains its own Yjs session.
- **9C** The canvas_request and canvas messages synchronize peers directly. Reconnection exchanges state. Revision polling repairs missed updates. Wall rendering and controller overlays remain independent of the editor's connection. A browser draft survives a temporary disconnect on the same slide in the same tab. There is no durable offline browser repository.
- **9D** The canvas_flush and canvas_flushed messages coordinate manual saves. Immutable snapshots contain ordinary layers. The private slide index records names and order. Membership follows the latest working copy. The existing workspace release API pins a saved stage revision explicitly. A fork receives fresh collaboration history and requires a new pin to publish changed code.
