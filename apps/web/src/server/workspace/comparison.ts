import type { StageContent } from '~/lib/releaseChecks';
import { screenProgramOf } from '~/lib/types';

import type { Bundle } from './build';
import { digest } from './store';

type Snapshot = { content: StageContent; bundle?: Bundle };
function inventory({ content, bundle }: Snapshot) {
    const items = new Map<string, string>();
    const labels = new Map<string, string>();
    function record(key: string, label: string, value: unknown) {
        items.set(key, digest(JSON.stringify(value)));
        labels.set(key, label);
    }
    for (const [index, slide] of content.slides.entries())
        record('slide:' + slide.id, 'Slide ' + (index + 1) + ' · ' + slide.name, [index, slide]);
    for (const program of bundle?.programs ?? []) {
        const key = program.kind + '/' + program.name;
        record('program:' + key, key, [program.code, program.parameters, program.storage]);
    }
    for (const [path, media] of Object.entries(bundle?.media ?? {}))
        record('media:' + path, path + ' · ' + media.name, [media.id, media.version]);
    for (const [path, hash] of Object.entries({ ...bundle?.assets, ...bundle?.assetParts }))
        record('asset:' + path, path, hash);
    for (const [name, config] of Object.entries(bundle?.services ?? {}))
        record(
            'service:' + name,
            'Service · ' + name + ' · ' + config.mode + ' · v' + config.version,
            config
        );
    for (const [name, seconds] of Object.entries(bundle?.schedules ?? {}))
        record(
            'schedule:' + name,
            'Schedule · ' +
                name +
                ' every ' +
                seconds +
                's' +
                (bundle?.boundTasks?.includes(name) ? ' while bound' : ''),
            [seconds, !!bundle?.boundTasks?.includes(name)]
        );
    return { items, labels };
}
export function compareRevision(before: Snapshot, after: Snapshot) {
    const old = inventory(before),
        next = inventory(after);
    const changes = [];
    for (const [key, value] of next.items) {
        if (old.items.get(key) === value) continue;
        changes.push({
            action: old.items.has(key) ? 'Changed' : 'Added',
            label: next.labels.get(key)!,
            from: old.labels.get(key) ?? null
        });
    }
    for (const key of old.items.keys())
        if (!next.items.has(key))
            changes.push({ action: 'Removed', label: old.labels.get(key)!, from: null });
    return changes;
}
export function describePrograms({ bundle, content }: Snapshot) {
    return (bundle?.programs ?? []).map(({ kind, name, path, parameters, dependencies }) => {
        const uses: string[] = [];
        for (const slide of content.slides) {
            if (kind === 'slide' && screenProgramOf(slide.program)?.name === name)
                uses.push(slide.name + ' · background');
            for (const layer of slide.layers)
                if (layer.type === 'web' && layer.url === 'vizzy:' + kind + '/' + name)
                    uses.push(slide.name + ' · layer ' + layer.numericId);
        }
        return { kind, name, path, parameters, dependencies, uses };
    });
}
