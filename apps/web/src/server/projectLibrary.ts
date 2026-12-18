import { projectLibraryCollections } from '@repo/db/project-library';
import { StageLayout, type Collaborator } from '@repo/db/schema';
import { ObjectId, type Db, type Document } from 'mongodb';

import type {
    ProjectFilters,
    StaffFilters,
    LibraryPage,
    StaffRow,
    Definition,
    Batch,
    BatchResult,
    libraryEdit
} from '../lib/projectLibrary';
import { selectedLabels, selectedFacets } from '../lib/projectLibrary';
import type { z } from '../lib/zod';
import { projectReport } from './governance';
import { literal, contentMatches, type Actor } from './librarySearch';

// Keep the common project filter independent of staff joins. Callers must supply
// their own visibility scope before using it outside the operator endpoint.
export function projectMatch(f: ProjectFilters): Document {
    const match: Document = { deletedAt: f.archived ? { $ne: null } : null };
    const { tags, organisations, owners } = selectedFacets(f);
    if (organisations.length) match.authorOrganisation = { $in: organisations };
    if (f.visibility) match.visibility = f.visibility;
    if (tags.length) match.tags = f.everyTag ? { $all: tags } : { $in: tags };
    if (owners.length)
        match.collaborators = {
            $elemMatch: { role: 'owner', email: { $in: owners.map((e) => e.toLowerCase()) } }
        };
    if (f.since || f.until)
        match.updatedAt = {
            ...(f.since ? { $gte: Date.parse(f.since) } : {}),
            ...(f.until ? { $lt: Date.parse(f.until) + 86400000 } : {})
        };
    if (f.q) {
        const term = literal(f.q);
        match.$or = [
            'name',
            'description',
            'createdBy',
            'authorOrganisation',
            'tags',
            'collaborators.email'
        ].map((field) => ({ [field]: term }));
        if (/^[a-f\d]{24}$/i.test(f.q)) match.$or.push({ _id: new ObjectId(f.q) });
    }
    const rules = f.rules
        ?.filter((r) => r.value)
        .map((r) => ({ [r.field]: r.exclude ? { $not: literal(r.value) } : literal(r.value) }));
    if (rules?.length) match.$and = f.anyRule ? [{ $or: rules }] : rules;
    return match;
}

const staffJoin: Document[] = [
    {
        $lookup: {
            from: 'projectAdminMetadata',
            localField: '_id',
            foreignField: '_id',
            as: 'staff'
        }
    },
    {
        $set: {
            labels: { $ifNull: [{ $first: '$staff.labels' }, []] },
            collections: { $ifNull: [{ $first: '$staff.collections' }, []] }
        }
    }
];
const publicationStages: Document[] = [
    {
        $set: {
            stage: {
                $ifNull: [
                    {
                        $first: {
                            $filter: {
                                input: '$stages',
                                cond: {
                                    $eq: ['$$this.id', { $ifNull: ['$defaultStageId', 'main'] }]
                                }
                            }
                        }
                    },
                    { headCommitId: '$headCommitId', publishedCommitId: '$publishedCommitId' }
                ]
            }
        }
    },
    {
        $set: {
            publication: {
                $cond: [
                    '$stage.publishedCommitId',
                    {
                        $cond: [
                            {
                                $and: [
                                    '$stage.headCommitId',
                                    { $ne: ['$stage.headCommitId', '$stage.publishedCommitId'] }
                                ]
                            },
                            'changes',
                            'published'
                        ]
                    },
                    'draft'
                ]
            }
        }
    }
];

async function staffMatches(db: Db, f: StaffFilters, actor?: Actor) {
    const hits = actor
        ? await contentMatches(db, actor, f)
        : new Map<string, NonNullable<StaffRow['hits']>>();

    const labels = selectedLabels(f);
    const needsStaff = !!(f.collection || labels.length);
    const match = projectMatch(f);
    if (f.q && f.scope !== 'metadata') {
        const ids = [...hits.keys()].map((id) => new ObjectId(id));
        if (!f.scope || f.scope === 'notes') {
            const notes = await projectLibraryCollections(db)
                .metadata.find({ note: literal(f.q) }, { projection: { _id: 1 } })
                .toArray();
            ids.push(...notes.map((n) => n._id));
        }
        match.$or = [...(f.scope ? [] : match.$or), { _id: { $in: ids } }];
    }
    // Older projects may have BSON dates instead of epoch milliseconds.
    const { updatedAt, ...metadataMatch } = match;
    const pipeline: Document[] = [
        { $match: metadataMatch },
        {
            $set: {
                updatedAt: { $toLong: '$updatedAt' },
                createdAt: { $toLong: '$createdAt' },
                authorOrganisation: { $ifNull: ['$authorOrganisation', ''] }
            }
        }
    ];
    if (f.project) pipeline.push({ $match: { _id: new ObjectId(f.project) } });
    if (f.review && actor) {
        const list = await projectReport(db, actor, !!f.archived);
        const key = f.review;
        pipeline.push({
            $match: {
                _id: {
                    $in: list
                        .filter((row) => row.flags.includes(key))
                        .map((row) => new ObjectId(row.id))
                }
            }
        });
    }
    if (updatedAt) pipeline.push({ $match: { updatedAt } });
    if (f.publication)
        pipeline.push(...publicationStages, {
            $match: {
                publication: f.publication === 'published' ? { $ne: 'draft' } : f.publication
            }
        });
    if (needsStaff)
        pipeline.push(...staffJoin, {
            $match: {
                ...(f.collection
                    ? { collections: f.collection === 'none' ? { $size: 0 } : f.collection }
                    : {}),
                ...(labels.length
                    ? { labels: f.anyLabel ? { $in: labels } : { $all: labels } }
                    : {})
            }
        });

    return { pipeline, needsStaff, hits };
}

// Snapshot only identifiers before preview. Never re-run a filter while mutating
// its members, since the action itself can move projects out of the result set.
export async function matchingIds(db: Db, filters: StaffFilters, actor?: Actor) {
    const { pipeline } = await staffMatches(db, filters, actor);
    pipeline.push({ $project: { _id: 0, id: { $toString: '$_id' } } });
    const rows = await projectLibraryCollections(db)
        .projects.aggregate<{ id: string }>(pipeline, { collation: { locale: 'en', strength: 2 } })
        .toArray();
    return rows.map((row) => row.id);
}

export async function staffPage(db: Db, { filters: f, cursor, limit }: LibraryPage, actor?: Actor) {
    const sort = f.sort ?? 'updatedAt';
    const direction = f.ascending ? 1 : -1;
    const cmp = f.ascending ? '$gt' : '$lt';
    const { pipeline, needsStaff, hits } = await staffMatches(db, f, actor);
    const rows: Document[] = [];
    if (cursor)
        rows.push({
            $match: {
                $or: [
                    { [sort]: { [cmp]: cursor.value } },
                    { [sort]: cursor.value, _id: { [cmp]: new ObjectId(cursor.id) } }
                ]
            }
        });
    rows.push({ $sort: { [sort]: direction, _id: direction } }, { $limit: limit + 1 });
    if (!needsStaff) rows.push(...staffJoin);
    if (!f.publication) rows.push(...publicationStages);
    rows.push({
        $project: {
            _id: 0,
            id: { $toString: '$_id' },
            name: 1,
            authorOrganisation: 1,
            labels: 1,
            collections: 1,
            publication: 1,
            visibility: 1,
            createdAt: 1,
            updatedAt: 1,
            archived: { $ne: [{ $ifNull: ['$deletedAt', null] }, null] },
            owners: {
                $map: {
                    input: {
                        $filter: {
                            input: { $ifNull: ['$collaborators', []] },
                            cond: { $eq: ['$$this.role', 'owner'] }
                        }
                    },
                    in: '$$this.email'
                }
            }
        }
    });
    pipeline.push({ $facet: { rows, total: [{ $count: 'count' }] } });
    const [page] = await projectLibraryCollections(db)
        .projects.aggregate<{ rows: StaffRow[]; total: { count: number }[] }>(pipeline, {
            collation: { locale: 'en', strength: 2 }
        })
        .toArray();
    const items = page!.rows.slice(0, limit);
    for (const row of items) if (hits.has(row.id)) row.hits = hits.get(row.id);
    const last = items.at(-1);
    return {
        items,
        total: page!.total[0]?.count ?? 0,
        next: last && page!.rows.length > limit ? { id: last.id, value: last[sort] } : undefined
    };
}

const metadata = (db: Db) => projectLibraryCollections(db).metadata;
const definitions = (db: Db) => projectLibraryCollections(db).definitions;
export async function staffOptions(db: Db, email: string) {
    const entries = await definitions(db)
        .find({ $or: [{ kind: { $ne: 'view' } }, { shared: true }, { creator: email }] })
        .sort({ name: 1 })
        .toArray();
    const { projects } = projectLibraryCollections(db);
    const [organisations, tags, owners] = await Promise.all([
        projects.distinct<string>('authorOrganisation'),
        projects.distinct<string>('tags'),
        projects
            .aggregate<{ _id: string }>([
                { $unwind: '$collaborators' },
                { $match: { 'collaborators.role': 'owner' } },
                { $group: { _id: '$collaborators.email' } }
            ])
            .toArray()
    ]);
    const sorted = (values: string[]) =>
        values
            .filter((s) => typeof s === 'string' && s.trim() && s.length <= 200)
            .sort((a, b) => a.localeCompare(b));
    return {
        items: entries.map(({ _id, ...v }) => ({ ...v, id: String(_id) }) as Definition),
        organisations: sorted(organisations),
        tags: sorted(tags),
        owners: sorted(owners.map((o) => o._id))
    };
}

// The format a project is made for: its default stage's wall layout.
function defaultStageLayout(project: Document) {
    const stages = Array.isArray(project.stages) ? project.stages : [];
    const stage = stages.find((s: { id?: unknown }) => s?.id === project.defaultStageId);
    const layout = StageLayout.safeParse(stage?.layout);
    return layout.success ? layout.data : null;
}

export async function staffDetail(db: Db, id: string) {
    const _id = new ObjectId(id);
    const [project, meta, signage] = await Promise.all([
        projectLibraryCollections(db).projects.findOne(
            { _id },
            {
                projection: {
                    createdBy: 1,
                    description: 1,
                    tags: 1,
                    collaborators: 1,
                    defaultStageId: 1,
                    stages: 1
                }
            }
        ),
        metadata(db).findOne({ _id }),
        projectLibraryCollections(db).signage.countDocuments({
            deletedAt: null,
            'entries.projectId': id
        })
    ]);
    if (!project) throw new Error('Project no longer exists');
    return {
        createdBy: String(project.createdBy),
        description: String(project.description ?? ''),
        tags: (project.tags ?? []) as string[],
        collaborators: (project.collaborators ?? []) as Collaborator[],
        madeFor: defaultStageLayout(project),
        note: meta?.note ?? '',
        signage
    };
}

export async function editLibrary(db: Db, email: string, edit: z.infer<typeof libraryEdit>) {
    const defs = definitions(db);
    if (edit.action === 'create') {
        const item = edit.item;
        if (
            item.kind === 'collection' &&
            item.parent &&
            !(await defs.findOne({ _id: new ObjectId(item.parent), kind: 'collection' }))
        )
            throw new Error('Parent collection unavailable');
        const { insertedId } = await defs.insertOne(
            { ...item, creator: email },
            { ignoreUndefined: true }
        );
        return String(insertedId);
    }
    const _id = new ObjectId(edit.id);
    if (edit.action === 'note') {
        if (
            !(await projectLibraryCollections(db).projects.findOne(
                { _id },
                { projection: { _id: 1 } }
            ))
        )
            throw new Error('Project unavailable');
        await metadata(db).updateOne({ _id }, { $set: { note: edit.note } }, { upsert: true });
    } else {
        const filter = { _id, $or: [{ kind: { $ne: 'view' } }, { creator: email }] };
        if (edit.action === 'rename') {
            const update = edit.colour
                ? { name: edit.name, colour: edit.colour }
                : { name: edit.name };
            if (
                !(
                    await defs.updateOne(edit.colour ? { ...filter, kind: 'label' } : filter, {
                        $set: update
                    })
                ).matchedCount
            )
                throw new Error('Item unavailable');
        } else {
            const removed = await defs.findOneAndDelete(filter);
            if (!removed) throw new Error('Item unavailable');
            if (removed.kind === 'collection') {
                await defs.updateMany({ parent: edit.id }, { $unset: { parent: '' } });
                await metadata(db).updateMany(
                    { collections: edit.id },
                    { $pull: { collections: edit.id } }
                );
            }
            if (removed.kind === 'label')
                await metadata(db).updateMany({ labels: edit.id }, { $pull: { labels: edit.id } });
        }
    }
    return edit.id;
}

export async function applyBatch(
    db: Db,
    actor: Actor,
    { action: a, ids, preview, operation }: Batch,
    onChange: (id: string) => Promise<void>
) {
    const projects = projectLibraryCollections(db).access;
    const targets = [...new Set(ids)];
    const records = await projects
        .find(
            { _id: { $in: targets.map((id) => new ObjectId(id)) } },
            {
                projection: {
                    name: 1,
                    deletedAt: 1,
                    collaborators: 1,
                    description: 1,
                    authorOrganisation: 1,
                    tags: 1
                }
            }
        )
        .toArray();
    const byId = new Map(records.map((p) => [String(p._id), p]));
    const referenced =
        a.type === 'archive'
            ? await projectLibraryCollections(db).signage.distinct<string>('entries.projectId', {
                  deletedAt: null,
                  'entries.projectId': { $in: targets }
              })
            : [];
    const assignments =
        a.type === 'label' ? [...new Set(a.ids)] : a.type === 'collection' ? [a.id] : [];
    const assigned = new Set<string>();
    if (a.type === 'label' || a.type === 'collection') {
        const count = await definitions(db).countDocuments({
            _id: { $in: assignments.map((id) => new ObjectId(id)) },
            kind: a.type
        });
        if (count !== assignments.length) throw new Error('Item unavailable');
        if (preview) {
            const field = a.type === 'label' ? 'labels' : 'collections';
            const matches = await metadata(db)
                .find(
                    {
                        _id: { $in: records.map((r) => r._id) },
                        [field]: a.remove ? { $in: assignments } : { $all: assignments }
                    },
                    { projection: { _id: 1 } }
                )
                .toArray();
            for (const m of matches) assigned.add(String(m._id));
        }
    }
    const results: BatchResult[] = [];
    for (const id of targets) {
        const p = byId.get(id);
        const result: BatchResult = { id, name: p?.name ?? id };
        results.push(result);
        if (!p) {
            result.reason = 'Project missing';
            continue;
        }
        const _id = p._id;
        try {
            if (a.type === 'metadata') {
                const permission = {
                    collaborators: {
                        $elemMatch: { email: actor.email, role: { $in: ['owner', 'editor'] } }
                    }
                };
                if (
                    actor.role !== 'admin' &&
                    !p.collaborators?.some(
                        (c) => c.email === actor.email && ['owner', 'editor'].includes(c.role)
                    )
                ) {
                    result.reason = 'Editor required';
                    continue;
                }
                const value =
                    a.field === 'tags'
                        ? [
                              ...new Set(
                                  a.value
                                      .split(',')
                                      .map((t) => t.trim())
                                      .filter(Boolean)
                              )
                          ]
                        : a.value;
                if (JSON.stringify(p[a.field]) === JSON.stringify(value)) {
                    result.reason = 'Already in target state';
                    continue;
                }
                if (preview) continue;
                const change = await projects.updateOne(
                    {
                        _id,
                        ...(actor.role === 'admin' ? {} : permission),
                        [a.field]: p[a.field] ?? null
                    },
                    { $set: { [a.field]: value, updatedAt: Date.now() }, $inc: { _version: 1 } }
                );
                if (!change.modifiedCount) {
                    result.reason = 'Project changed';
                    continue;
                }
            } else if (a.type === 'undo') {
                const undo = (
                    await metadata(db).findOne({
                        _id,
                        'undo.actor': actor.email,
                        'undo.operation': a.operation,
                        'undo.expires': { $gt: Date.now() }
                    })
                )?.undo;
                if (!undo) {
                    result.reason = 'Change expired or superseded';
                    continue;
                }
                const existing = await definitions(db).countDocuments({
                    _id: { $in: undo.before.map((i) => new ObjectId(i)) },
                    kind: undo.field === 'labels' ? 'label' : 'collection'
                });
                if (existing !== undo.before.length) {
                    result.reason = 'Definition removed';
                    continue;
                }
                if (preview) continue;
                const change = await metadata(db).updateOne(
                    { _id, undo, [undo.field]: undo.after },
                    { $set: { [undo.field]: undo.before }, $unset: { undo: '' } }
                );
                if (!change.modifiedCount) {
                    result.reason = 'Membership changed';
                    continue;
                }
            } else if (a.type === 'archive' || a.type === 'restore') {
                const owner = {
                    collaborators: { $elemMatch: { email: actor.email, role: 'owner' } }
                };
                if (
                    actor.role !== 'admin' &&
                    !p.collaborators?.some(
                        (c: Collaborator) => c.role === 'owner' && c.email === actor.email
                    )
                ) {
                    result.reason = 'Owner required';
                    continue;
                }
                if (referenced.includes(id)) {
                    result.reason = 'Used in signage';
                    continue;
                }
                if (!!p.deletedAt === (a.type === 'archive')) {
                    result.reason = 'Already in target state';
                    continue;
                }
                if (preview) continue;
                const now = Date.now();
                const changed = await projects.updateOne(
                    {
                        _id,
                        deletedAt: p.deletedAt ?? null,
                        ...(actor.role === 'admin' ? {} : owner)
                    },
                    a.type === 'archive'
                        ? { $set: { deletedBy: actor.email, deletedAt: now, updatedAt: now } }
                        : { $set: { updatedAt: now }, $unset: { deletedBy: '', deletedAt: '' } }
                );
                if (!changed.matchedCount) {
                    result.reason = 'Project changed';
                    continue;
                }
            } else if (a.type === 'access') {
                if (p.collaborators?.some((c: Collaborator) => c.email === a.email)) {
                    result.reason = 'Already a collaborator';
                    continue;
                }
                if (preview) continue;
                const changed = await projects.updateOne(
                    { _id, 'collaborators.email': { $ne: a.email } },
                    {
                        $push: { collaborators: { email: a.email, role: a.role } },
                        $set: { updatedAt: Date.now() }
                    }
                );
                if (!changed.matchedCount) {
                    result.reason = 'Access changed';
                    continue;
                }
            } else {
                if (preview) {
                    if (assigned.has(id) !== a.remove) result.reason = 'Already in target state';
                    continue;
                }
                const field = a.type === 'label' ? 'labels' : 'collections';

                const previous = await metadata(db).findOne({ _id });
                const before = previous?.[field] ?? [];
                const after = a.remove
                    ? before.filter((i) => !assignments.includes(i))
                    : [...new Set([...before, ...assignments])];
                if (after.length === before.length) {
                    result.reason = 'Already in target state';
                    continue;
                }
                const updated = await metadata(db).updateOne(
                    { _id, [field]: previous?.[field] ?? { $exists: false } },
                    {
                        $set: {
                            [field]: after,
                            undo: {
                                field,
                                before,
                                after,
                                actor: actor.email,
                                operation,
                                expires: Date.now() + 600000
                            }
                        }
                    },
                    { upsert: !previous }
                );
                if (!updated.modifiedCount && !updated.upsertedCount) {
                    result.reason = 'Already in target state';
                    continue;
                }
            }
            await onChange(id);
        } catch {
            result.reason = 'Update failed';
        }
    }
    return results;
}

export async function exportRows(db: Db, ids: string[]) {
    const rows = await projectLibraryCollections(db)
        .projects.find(
            { _id: { $in: ids.map((i) => new ObjectId(i)) } },
            {
                projection: {
                    name: 1,
                    description: 1,
                    authorOrganisation: 1,
                    tags: 1,
                    visibility: 1,
                    updatedAt: 1
                }
            }
        )
        .toArray();
    return rows.map((r) => [
        String(r._id),
        String(r.name),
        String(r.authorOrganisation ?? ''),
        String(r.description ?? ''),
        String(r.tags ?? []),
        String(r.visibility ?? ''),
        new Date(r.updatedAt).toISOString()
    ]);
}
