import { randomUUID } from 'node:crypto';

import { ObjectId } from 'mongodb';

import { objectStore } from '~/lib/assetStorage';
import { screenProgramOf } from '~/lib/types';

import { dbCol, collections } from '../collections';
import { buildRevision } from './build';
import { settings } from './settings';
import { conflict, repository, type Repository, type Head, WorkspaceError } from './store';
import { coordinate } from './studioBus';

export type Draft = {
    _id: string;
    version: number;
    config: number;
    owner?: string;
    until?: number;
    hash?: string;
    at?: number;
    error?: string;
    previous?: string;
};
const drafts = collections.draftPreviews;
export const sourceKey = (project: string, branch?: string) =>
    branch ? project + ':' + branch : project;

// One fenced compiler per source. A failed compile never replaces the last good artifact.
export async function compileDraft(repo: Repository, base: Head) {
    const config = await settings(repo);
    const _id = sourceKey(repo.id, repo.branch);
    const version = base.version;
    const key = { _id, version, config: config.version };
    const owner = randomUUID();
    for (let attempt = 0; attempt < 60; attempt++) {
        const last = await drafts.findOne({ _id });
        if (last && (last.version > version || last.config > config.version)) throw conflict();
        if (
            last?.version === version &&
            last.config === config.version &&
            !last.owner &&
            (last.error ? (last.until ?? 0) > Date.now() : last.hash)
        )
            return { hash: last.hash, error: last.error, version };
        if (last?.owner && (last.until ?? 0) > Date.now()) {
            await new Promise((r) => setTimeout(r, 150));
            continue;
        }
        try {
            const acquired = await drafts.updateOne(
                last
                    ? {
                          _id,
                          version: last.version,
                          config: last.config,
                          owner: last.owner ?? { $exists: false }
                      }
                    : { _id, version: { $exists: false } },
                {
                    $set: { version, config: config.version, owner, until: Date.now() + 30000 },
                    $unset: { error: '' }
                },
                { upsert: !last }
            );
            if (!acquired.matchedCount && !acquired.upsertedCount) continue;
        } catch (e) {
            if ((e as { code?: number }).code === 11000) continue;
            throw e;
        }
        let hash: string;
        try {
            hash = (await buildRevision(repo, base, config, true)).hash;
        } catch (e) {
            const error =
                e instanceof WorkspaceError && e.status !== 503
                    ? e.message
                    : 'Preview compiler unavailable. You can keep editing.';
            await drafts.updateOne(
                { ...key, owner },
                { $set: { error, until: Date.now() + 750 }, $unset: { owner: '' } }
            );
            return { error, hash: last?.hash, version };
        }
        if (
            (await repo.head()).version !== version ||
            (await settings(repo)).version !== config.version
        ) {
            await drafts.updateOne({ ...key, owner }, { $set: { until: 0 } });
            throw conflict();
        }
        const at = Date.now() + 4200;
        const won = await drafts.updateOne(
            { ...key, owner },
            {
                $set: { hash, at, ...(last?.hash ? { previous: last.hash } : {}) },
                $unset: { owner: '', until: '', error: '' }
            }
        );
        if (!won.matchedCount) throw conflict();
        const staged = await collections.previewSessions.updateOne(
            { _id, version: { $lte: version }, ...(await import('./previewSession')).valid },
            { $set: { requested: hash, version }, $unset: { rejected: '' } }
        );
        if (!staged.matchedCount)
            await coordinate(_id, { type: 'built', hash, at, version, id: randomUUID() });
        return { hash, version };
    }
    throw new WorkspaceError('Compiler busy', 409);
}

// A visual-editor bind must work before anyone opens Studio Code.
export async function prepareLiveDraft(project: string, commit: string) {
    const source = await dbCol.commits.liveSource(project, commit);
    if (!source) return;
    const repo = repository(collections.workspace, objectStore(), project, source.branch);
    const base = await repo.head();
    if (!base.files.length) return;
    const result = await compileDraft(repo, base);
    if (result.error) console.warn('[Workspace] Live preview build failed', project);
    if (!result.hash || !base.files.some((f) => /^server\/index\.tsx?$/.test(f.path))) return;
    // Bind starts an isolated, input-free preview. Preserve explicit sessions and their modes.
    const _id = sourceKey(project, source.branch);
    const active = await collections.previewSessions.findOne(
        { _id, ...(await import('./previewSession')).valid },
        { projection: { _id: 1 } }
    );
    if (active) return;
    const draft = await drafts.findOne({ _id, hash: result.hash, version: base.version });
    if (!draft) return;
    try {
        await collections.previewSessions.replaceOne(
            { _id, expires: { $lte: new Date() } },
            {
                project,
                automatic: true,
                mode: 'replay',
                generation: randomUUID(),
                expires: new Date(Date.now() + 45000),
                version: base.version,
                requested: result.hash,
                samples: '{}',
                sequence: 0,
                commands: [],
                receipts: []
            },
            { upsert: true, writeConcern: { w: 'majority' } }
        );
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
    }
}

export async function liveArtifact(project: string, commit: string, requested: string | null) {
    const head = await dbCol.commits.liveSource(project, commit);
    if (!head) return;
    const row = await drafts.findOne({ _id: sourceKey(project, head.branch) });
    if (!row?.hash) return;
    const preview = await collections.previewSessions.findOne(
        { _id: row._id, ...(await import('./previewSession')).valid },
        { projection: { active: 1 } }
    );
    const active = preview?.active ?? row.hash;
    if (requested && requested !== active && requested !== row.previous) return;
    return requested || active;
}

export async function sessions(repo: Repository) {
    const project = await dbCol.projects.findById(repo.id);
    const walls = await dbCol.walls.find({ boundProjectId: repo.id, boundSource: 'live' });
    const result = [];
    const heads = await dbCol.commits.find(
        {
            projectId: new ObjectId(repo.id),
            isMutableHead: true
        },
        { projection: { canvasCheckpoints: 0, canvasHistory: 0, canvasIndex: 0 } }
    );
    for (const head of heads) {
        const stage = project?.stages.find((s) => s.id === head.stageId && !s.archivedAt);
        if (!stage || head.workspaceBranch !== repo.branch) continue;
        for (const slide of head.content.slides) {
            const program = screenProgramOf(slide.program);
            result.push({
                commit: head.id,
                stage:
                    stage.name + (stage.headCommitId === head.id ? '' : ' · ' + head.id.slice(-6)),
                layout: stage.layout,
                slide: slide.id,
                name: slide.name,
                program,
                entries: [
                    ...(program ? ['slide/' + program.name] : []),
                    ...slide.layers.flatMap((layer) =>
                        layer.type === 'web' &&
                        typeof layer.url === 'string' &&
                        layer.url.startsWith('vizzy:')
                            ? [layer.url.slice(6)]
                            : []
                    )
                ],
                walls: walls
                    .filter(
                        (w) =>
                            !w.programPreview &&
                            w.boundCommitId === head.id &&
                            w.boundSlideId === slide.id
                    )
                    .map((w) => w.wallId)
            });
        }
    }
    return result;
}
