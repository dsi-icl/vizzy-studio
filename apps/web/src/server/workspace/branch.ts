import { objectStore } from '~/lib/assetStorage';
import { collections } from '~/server/collections';

import { forkSource } from './git';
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
    await forkSource(
        repository(db, storage, project, from),
        repository(db, storage, project, to),
        pinned ?? undefined
    );
}
