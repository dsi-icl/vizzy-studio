import { getWorkspaceSettings, saveWorkspaceSettings } from '@repo/db/config';
import type { ClientSession } from 'mongodb';

import { workspaceSettings, type Settings, discover } from '~/lib/workspace';
import { z } from '~/lib/zod';

import { commitFiles } from './git';
import { WorkspaceError, type Repository, type Head } from './store';

const scope = (repo: Repository) => (repo.branch ? repo.id + ':' + repo.branch : repo.id);
export async function settings(repo: Repository) {
    const id = scope(repo);
    let row = await getWorkspaceSettings(id);
    // Pre-existing presentation forks shared main's settings. Snapshot them once.
    if (!row && repo.branch && !(await repo.head()).refName) {
        const previous = await getWorkspaceSettings(repo.id);
        await saveWorkspaceSettings(
            id,
            previous?.value ?? { sdk: 1, schedules: {} },
            0,
            'workspace-migration'
        );
        row = await getWorkspaceSettings(id);
    }
    return {
        version: row?.version ?? 0,
        value: workspaceSettings.parse(row?.value ?? { sdk: 1, schedules: {} })
    };
}

export async function updateSettings(
    repo: Repository,
    base: Head,
    version: number,
    value: Settings,
    email: string,
    session?: ClientSession
) {
    const services = new Set(
        discover(base.files.map((f) => f.path))
            .filter((e) => e.kind === 'service')
            .map((e) => e.name)
    );
    if (Object.keys(value.services ?? {}).some((n) => !services.has(n)))
        throw new WorkspaceError('Select an existing service');
    const tasks = new Set(
        discover(base.files.map((f) => f.path))
            .filter((e) => e.kind === 'task')
            .map((e) => e.name)
    );
    if (
        value.boundTasks?.some((n) => !Object.hasOwn(value.schedules, n)) ||
        Object.keys(value.schedules).some((name) => !tasks.has(name))
    )
        throw new WorkspaceError('Select an existing task');
    if (!(await saveWorkspaceSettings(scope(repo), value, version, email, session)))
        throw new WorkspaceError(
            'Workspace settings changed elsewhere. Reopen the panel before saving.',
            409
        );
    return { version: version + 1, value };
}

// Retryable, one-way import. Persist the settings first, so an interrupted
// cleanup can only retry removal, never overwrite an edited schedule.
export async function openWorkspace(repo: Repository) {
    const base = await repo.head();
    const legacy = base.files.find((f) => f.path === 'vizzy.json');
    if (!legacy) return base;
    const raw = (await repo.read(legacy.hash)).toString();
    let value: Settings;
    try {
        const parsed = workspaceSettings
            .extend({
                version: z.literal(1),
                schedules: workspaceSettings.shape.schedules.default({})
            })
            .parse(JSON.parse(raw));
        value = { sdk: parsed.sdk, schedules: parsed.schedules };
    } catch {
        // Leave unrecognised user content available for inspection and explicit deletion.
        return base;
    }
    if (!(await getWorkspaceSettings(scope(repo))))
        await saveWorkspaceSettings(scope(repo), value, 0, 'workspace-migration');
    const files = base.files.filter((f) => f !== legacy);
    if (base.dirty) return repo.save(base, { files, dirty: true });
    // Existing Git history stays intact. Never commit unrelated draft edits.
    return commitFiles(
        repo,
        { ...base, files, dirty: true },
        'Move project schedules into Vizzy settings'
    );
}
