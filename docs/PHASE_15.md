# Authoring and restoring programmable presentations

> Historical implementation notes. For current source branches, test fixtures and named inputs, use the [workspace guide](WORKSPACE_STAGING.md). Application-specific examples and installers have been retired.

## Place a configurable element

Create an element in **Code**, then select it from **Insert element** in the slide editor. Select the layer and open **Settings** to edit that placement or open its source in the same workspace branch. The layer retains its existing position and size. Two placements of the same program can have different settings.

```tsx
import { defineElement, h } from '@vizzy/sdk';

export const parameters = {
    heading: { label: 'Heading', default: 'London' },
    size: { label: 'Font size in pixels', default: 36, min: 10, max: 96 },
    visible: { label: 'Show heading', default: true }
} as const;

export default defineElement(({ parameters: values }) => (
    <main style={'font-size:' + (values?.size ?? 36) + 'px'}>
        {values?.visible === false ? '' : (values?.heading ?? 'London')}
    </main>
));
```

Studio reads the static literal without running the source. Only text, finite numbers and booleans are supported. The element receives resolved settings in its screen context. Background settings stay on the slide event. Each element stores its overrides as one field on the existing canvas layer. **Reset to defaults** clears overrides when applied. The editor reads the current workspace definitions. Review checks the actual build, including missing entries, changed types, removed fields and numeric limits. Existing layers without overrides inherit the defaults of their pinned build. Update all editing gateways and clients before saving new settings, since earlier schemas can discard unknown layer fields.

## Optional Bitcoin example

DO Bitcoin and DO Starter are separate applications. The sample below illustrates Vizzy’s integration contract. Neither application is being merged into Vizzy. Its feature set does not define Vizzy’s roadmap.

1. Choose **Code → Bitcoin starter → Add Bitcoin starter**. This creates three drafts in one version-checked write. Existing paths and conflicting program names block the operation. No release or network access is enabled.
2. Commit the source. Insert **Bitcoin** on a slide, adjust the heading, chart length and transaction ID visibility, then review the stage. Review can show the layout and controller without subscribing to a feed.
3. For a live test, a project administrator can opt in under **Runtime → Tasks and feeds**. This permission is project-wide and remains independent of release selection. Publish and launch the release from the gallery.
4. Use the controller to switch between output count and total BTC outputs per transaction. **Pause** retains the displayed sample on that wall while the project broker continues receiving data. **Resume** displays the latest available sample. State is checkpointed per wall and release.

The starter uses the existing leased read-only Bitcoin broker and the SDK sample backend. It uses a bounded recent sample, with no direct guest network access. Totals include change outputs. Samples can be stale, duplicated or missed. This implementation covers the live chart workflow. Historical block exploration, address labels, graph layouts and 3D modes belong to the independent Bitcoin application. The native element runs inside Vizzy’s sandboxed rendering frame.

## Compare and restore

**Stages** labels pinned revisions with their build digest. Review compares the candidate with the current published pointer. It lists slide additions, changes, reordering and removals, compiled program changes and task schedule changes. Expand a program to see placement names and layer IDs, the entry path and the set of local files reached during compilation, including transitive imports. Old builds can lack import metadata. Dynamic SDK calls, external services and record dependencies are outside this inventory. The comparison works at slide and compiled program level. It does not display a line-by-line Git diff.

For an earlier immutable pin, choose **Compare and restore**, inspect the preview and changes, then **Restore pinned release**. This uses the normal publish permissions and revalidates the stored build. It checks that the published pointer still matches the reviewed baseline. If another publisher wins, refresh and review again. A pinned build may have been prepared without ever being published.

- Future launches use the restored presentation and artifact. Relaunch running walls separately when appropriate.
- The scheduler reconciles against the restored release. Work already in flight may finish. Restoring does not reverse external effects, reset saved records or change the Git working copy.
- Ensure older code can read today's stored records. Keep the release objects and source packs available. The comparison needs access to both builds.

## Checks

Run the web unit tests, then the Linux workspace continuity tool with a disposable replica set. The Chromium test `workspace-release.spec.ts` requires TEST_WORKSPACE_RUNNER=1, a Linux build gateway and a freshly seeded disposable UI database. It creates drafts and publishes two fixture revisions. Reseed before independent suites. It leaves feed access disabled. The Linux continuity test uses simulated transactions and checks per-wall controls, takeover and command recovery.
