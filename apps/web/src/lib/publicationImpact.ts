import type { publicationImpact } from '~/server/workspace/impact';

import { workspace } from './workspaceClient';
export type Impact = Awaited<ReturnType<typeof publicationImpact>>;
export function impactLines(i: Impact) {
    const source = (sha: string | null, settings?: number) =>
        sha ? sha.slice(0, 10) + ' · settings ' + (settings ?? '—') : 'No code pin';
    const lines = [
        i.primary
            ? 'The default stage supplies project services to every wall.'
            : 'Project services continue to use the default stage.'
    ];
    if (i.before || i.after)
        lines.push(source(i.before, i.settingsBefore) + ' → ' + source(i.after, i.settingsAfter));
    for (const [label, items] of [
        ['Start', i.started],
        ['Stop', i.stopped],
        ['Continue', i.retained],
        ['Remain paused', i.paused],
        ['Incompatible checkpoints', i.incompatible]
    ] as const)
        if (items.length) lines.push(label + ' · ' + items.join(', '));
    if (i.tasksBefore.length || i.tasksAfter.length)
        lines.push(
            'Scheduled tasks · ' +
                (i.tasksBefore.join(', ') || 'none') +
                ' → ' +
                (i.tasksAfter.join(', ') || 'none')
        );
    if (i.walls) lines.push('Keep current revisions · ' + i.wallNames.join(', '));
    if (i.incompatible.length)
        lines.push(
            'Incompatible checkpoints will be replaced on the next successful write. Restoring a release cannot recover that data.'
        );
    return lines;
}
export async function confirmPublication(
    project: string,
    stage: string,
    action: 'publish' | 'unpublish' | 'default',
    title: string,
    expected: string | null,
    primary: boolean,
    defaultId?: string
) {
    const impact = await workspace<Impact>(
        project,
        'impact?' + new URLSearchParams({ stage, action })
    );
    if (
        impact.published !== expected ||
        impact.primary !== primary ||
        (defaultId && impact.defaultId !== defaultId)
    )
        throw Error('Stage changed. Refresh before continuing.');
    if (action !== 'default' && !impact.before && !impact.after && !impact.walls) return true;
    return window.confirm([title, ...impactLines(impact)].join('\n\n'));
}
