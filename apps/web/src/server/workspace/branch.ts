import { saveWorkspaceSettings } from '@repo/db/config';

import { objectStore } from '~/lib/assetStorage';
import { collections } from '~/server/collections';

import { forkSource } from './git';
import { readBundle } from './runs';
import { settings } from './settings';
import { repository } from './store';
export async function branchWorkspace(
    project: string,
    commit: string,
    from: string | undefined,
    to: string,
    restore: boolean
) {
    const db = collections.workspace,
        storage = objectStore();
    const pinned = restore ? await db.releases.findOne({ _id: commit, project }) : null;
    const source = repository(db, storage, project, from);
    const config = pinned
        ? await readBundle(source, pinned.artifact)
        : (await settings(source)).value;
    await saveWorkspaceSettings(
        project + ':' + to,
        {
            sdk: config.sdk,
            ...(config.library ? { library: config.library } : {}),
            ...(config.services ? { services: config.services } : {}),
            ...(config.boundTasks ? { boundTasks: config.boundTasks } : {}),
            schedules: config.schedules
        },
        0,
        'presentation-fork'
    );
    await forkSource(source, repository(db, storage, project, to), pinned ?? undefined);
}
