# Presentation limitations and follow-up checks

Phase 10 is implemented on the integration branch. See the [staging workflow](WORKSPACE_STAGING.md) and [decision record](PHASE_10_DECISIONS.md). These checks remain open for deployment.

## Mixed-slide staging checks

| ID  | Current limitation                                                                                                     | Evidence needed to close                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| P01 | One background per slide. Legacy programmable web layers remain separate.                                              | Check overlays and migrated projects on representative layouts.                                 |
| P02 | Entry references use names. Renaming a file can invalidate placements.                                                 | Verify diagnostics for renamed entries and incompatible parameter changes across stages.        |
| P03 | Freeze, pin and publish are separate durable steps behind one action.                                                  | Interrupt each step, retry and verify the previous publication survives conflicting publishers. |
| P04 | Composed review approximates one screen. Wall preview temporarily replaces a binding and excludes production services. | Check aligned playback, interrupted previews, expiry and concurrent rebind on a physical wall.  |
| P05 | A stage fork has independent source but shares project settings.                                                       | Exercise parallel Git pushes, schedule changes and republishing both forks.                     |
| P06 | Schedules follow the published revision. Older walls can still run a previous backend.                                 | Decide overlapping schedule policy before enabling version-specific work for older walls.       |
| P07 | Screen memory is local. Gallery navigation retains 128 transitions. Signage samples current state.                     | Measure timing and recovery under rapid navigation, lease loss and journal overflow.            |

## Collaboration and operational follow-up

| ID  | Current limitation                                                                                                                                                                                                             | Evidence needed to close                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C01 | Gateways host the slide Yjs documents. Existing-layer drafts are in browser memory for up to 100 layers. Closing the tab or leaving a slide loses pending edits. Same-field conflicts may be skipped.                          | Durable offline editing is deferred. Test browser restart, deletion, ID reuse and conflicting edits before promising it.                                                                                      |
| C02 | History is limited to 100 changes per editor connection and slide. Reconnect or slide switch resets it. Multi-layer operations can take several undo steps. Text, slide metadata and bulk replacement have separate semantics. | Test guarded undo after failover and slide commands. Verify one undo per multi-layer gesture.                                                                                                                 |
| C03 | Binary motion uses 16-bit layer addresses. Random allocation and local checks do not guarantee unique concurrent allocations across gateways.                                                                                  | Force the same ID on disconnected writers. Require both additions to survive or an explicit rejection before acknowledging success.                                                                           |
| C04 | Checkpoints share the MongoDB document budget with slide JSON. Remote projection scans the slide. No representative upper bound has been established.                                                                          | Measure head size, growth, CPU and latency on large, long-lived slides. Keep storage unchanged unless real projects show pressure. See the experiment below.                                                  |
| C05 | Manual saves wait up to six seconds for known peers. The barrier cannot cover an undiscovered peer or edits arriving after acknowledgement. Losing all replicas can lose uncheckpointed work.                                  | Exercise partitions, membership expiry, simultaneous saves, database elections and loss of every gateway. Verify recovery and report the possible loss window.                                                |
| C06 | Local multi-process checks do not establish capacity behind two load balancers or across the physical walls. Selective spatial delivery remains deferred.                                                                      | Test mixed media, rotation, rapid movement, reconnect and cold tile loads on representative independent hosts, including the 64-screen wall. Compare against full delivery before enabling spatial filtering. |
| C07 | Protocol 5 requires a coordinated gateway upgrade. A protocol mismatch can isolate peers sharing a database.                                                                                                                   | Rehearse upgrade, rollback and recovery from mismatched versions in staging before production.                                                                                                                |

See [cluster staging](CLUSTER_STAGING.md) for current checks and [integration status](INTEGRATION_STATUS.md) for storage, execution and deployment acceptance.

## Checkpoint size experiment

The 16 MiB BSON limit applies to one document. Each mutable stage working copy contains all its slides plus compressed, base64-encoded Yjs checkpoints and a slide index. Immutable stage revisions store slide content separately without the private checkpoints. Normal image and video references contribute metadata and URLs. Their external media bytes do not count toward this document.

Synthetic measurements using Vizzy’s Canvas.checkpoint, editIndex and BSON.calculateObjectSize. All slides had fresh checkpoints. The figures cover the slide content and collaboration fields, excluding unrelated commit metadata. Mixed slides alternated short text with HTML and serialized editor state, image URLs and rectangles. The drawing stress case used independent random floating-point coordinates, which compress poorly.

| Slides | Per slide                               | Content (MiB) | Collaboration (MiB) | Combined (MiB) |
| ------ | --------------------------------------- | ------------: | ------------------: | -------------: |
| 50     | 20 mixed layers                         |          0.40 |                0.18 |           0.58 |
| 100    | 50 mixed layers                         |          1.97 |                0.76 |           2.73 |
| 200    | 100 mixed layers                        |          7.86 |                2.86 |          10.72 |
| 50     | 10 persisted lines of 1,000 points each |         12.93 |               10.23 |          23.17 |

These are estimates from generated documents, not production measurements or a capacity guarantee. The final row would exceed the limit before insertion. It models saved geometry, excluding transient controller drawings. Long editing histories and large rich-text payloads were not measured. If actual projects approach the limit, measure the complete working copy with MongoDB’s $bsonSize and identify the largest fields before choosing a storage change.
