import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type Db, type Document } from 'mongodb';

import { reviewLabels, type ReportOptions, type StaffFilters } from '../lib/projectLibrary';
import { checks, inspections } from './libraryMaintenance';
import type { Actor } from './librarySearch';

type Flag = NonNullable<StaffFilters['review']>;
// Members are the collaborators alone, as in `projectRoleOf`: creating a project grants nothing.
function canInspect(actor: Actor, p: Document) {
    return (
        actor.role === 'admin' || !!p.collaborators?.some((c: Document) => c.email === actor.email)
    );
}
type ReportRow = {
    id: string;
    name: string;
    organisation: string;
    owners: string[];
    updated: number;
    bytes: number;
    assets: number;
    flags: Flag[];
    missing: number;
    details: string[];
    jobs: string[];
    failed: number;
    duplicates: string[];
    checked: number;
    readable: boolean;
};

// Staff can manage project metadata. Only compare private media, revisions
// and derived fingerprints across projects the caller may actually open.
export async function projectReport(db: Db, actor: Actor, archived = false) {
    const rows = new Map<string, ReportRow>();
    const matches = new Map<string, Set<string>>();
    function register(key: string, id: string) {
        if (!matches.has(key)) matches.set(key, new Set());
        matches.get(key)!.add(id);
    }
    const projects = projectLibraryCollections(db).projects.aggregate([
        { $match: { deletedAt: archived ? { $ne: null } : null } },
        {
            $project: {
                name: 1,
                authorOrganisation: 1,
                updatedAt: 1,
                collaborators: 1,
                createdBy: 1
            }
        },
        { $lookup: { from: checks, localField: '_id', foreignField: '_id', as: 'health' } }
    ]);
    for await (const p of projects) {
        const id = String(p._id);
        const readable = canInspect(actor, p);
        const health = readable ? p.health[0] : null;
        const owners: string[] = (p.collaborators ?? [])
            .filter((c: Document) => c.role === 'owner')
            .map((c: Document) => String(c.email));
        const updated = Number(p.updatedAt) || 0;
        const flags: Flag[] = [];
        if (updated && updated < Date.now() - 180 * 86400000) flags.push('inactive');
        if (!owners.length) flags.push('ownerless');
        rows.set(id, {
            id,
            owners,
            updated,
            name: String(p.name ?? 'Untitled'),
            organisation: String(p.authorOrganisation || 'Unassigned'),
            bytes: 0,
            assets: 0,
            missing: Number(health?.missing || 0),
            details: (health?.missingExamples ?? []).map(
                (name: string) => 'Unresolved reference · ' + name
            ),
            jobs: [],
            failed: 0,
            flags,
            duplicates: [],
            checked: Number(health?.checked || 0),
            readable
        });
        for (const fingerprint of health?.fingerprints ?? []) register('Slides ' + fingerprint, id);
    }
    const failed = new Map<string, string>();
    const filenames = new Map<string, string>();
    for await (const job of operationsCollections(db).jobs.find(
        { status: { $in: ['failed', 'stalled'] }, type: { $ne: 'recognize_image_text' } },
        {
            projection: {
                'payload.assetId': 1,
                'payload.sourceFilename': 1,
                'payload.uploadId': 1,
                type: 1
            }
        }
    )) {
        failed.set(
            String(
                job.payload?.assetId ??
                    (job.type === 'process_video_asset'
                        ? job.payload?.uploadId + '.mp4'
                        : job.payload?.sourceFilename)
            ),
            String(job._id)
        );
    }
    const assets = projectLibraryCollections(db).assets.aggregate([
        { $match: { deletedAt: null, hidden: { $ne: true } } },
        { $project: { projectId: 1, name: 1, url: 1, size: 1, 'deepZoom.status': 1 } },
        { $lookup: { from: inspections, localField: '_id', foreignField: '_id', as: 'files' } }
    ]);
    for await (const asset of assets) {
        const row = rows.get(String(asset.projectId));
        if (!row) continue;
        row.bytes += Number(asset.size) || 0;
        row.assets++;
        if (!row.readable) continue;
        const name = String(asset.name || asset.url);
        const jobId = failed.get(String(asset._id)) ?? failed.get(asset.url);
        if (
            asset.mediaFailed ||
            asset.deepZoom?.status === 'failed' ||
            failed.has(String(asset._id)) ||
            failed.has(asset.url)
        ) {
            row.failed++;
            if (row.details.length < 10) row.details.push('Processing failed · ' + name);
            if (jobId && row.jobs.length < 10) row.jobs.push(jobId);
        }
        const file = asset.files[0];
        if (file?.missing) {
            row.missing++;
            if (row.details.length < 10) row.details.push('Missing file · ' + name);
        }
        if (file?.hash) filenames.set(String(asset._id), name);
        if (file?.hash) register('File ' + file.hash, String(asset._id) + '/' + row.id);
    }
    for (const [key, ids] of matches) {
        if (ids.size < 2) continue;
        const label = key.slice(0, key.indexOf(' ') + 9);
        for (const value of ids) {
            const row = rows.get(value.split('/').at(-1)!)!;
            if (!row.duplicates.includes(label)) row.duplicates.push(label);
            if (value.includes('/') && row.details.length < 10)
                row.details.push(label + ' · ' + filenames.get(value.split('/')[0]!));
        }
    }
    for (const row of rows.values()) {
        if (row.duplicates.length) row.flags.push('duplicates');
        if (row.missing) row.flags.push('missing');
        if (row.failed) row.flags.push('failed');
    }
    return [...rows.values()].sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
}
const pageSize = 20;
export async function reportPage(
    db: Db,
    actor: Actor,
    { section, group, page, term }: ReportOptions
) {
    const projects = await projectReport(db, actor);
    const counts = { inactive: 0, missing: 0, failed: 0, duplicates: 0, ownerless: 0 };
    const summary = { projects: projects.length, checked: 0, bytes: 0, media: 0, counts };
    const search = term.trim().toLowerCase();
    const groups = new Map<string, { label: string; projects: number; bytes: number }>();
    const rows: ReportRow[] = [];
    const offset = page * pageSize;
    let total = 0;
    for (const p of projects) {
        if (p.checked) summary.checked++;
        if (p.missing || p.failed) summary.media++;
        summary.bytes += p.bytes;
        for (const key of p.flags) counts[key]++;
        if (
            section === 'bulk history' ||
            (section === 'health' && !p.flags.length) ||
            (section === 'duplicates' && !p.duplicates.length)
        )
            continue;
        if (
            search &&
            ![
                p.name,
                p.organisation,
                ...p.owners,
                ...p.duplicates,
                ...p.details,
                ...p.flags.map((key) => reviewLabels[key])
            ].some((v) => v.toLowerCase().includes(search))
        )
            continue;
        if (section === 'storage' && group !== 'project') {
            const keys =
                group === 'owner' ? (p.owners.length ? p.owners : ['No owner']) : [p.organisation];
            for (const key of keys) {
                const row = groups.get(key) ?? { label: key, projects: 0, bytes: 0 };
                row.projects++;
                row.bytes += p.bytes / keys.length;
                groups.set(key, row);
            }
        } else {
            if (total >= offset && rows.length < pageSize) rows.push(p);
            total++;
        }
    }
    const totals = [...groups.values()].sort(
        (a, b) => b.bytes - a.bytes || a.label.localeCompare(b.label)
    );
    total += totals.length;
    return {
        summary,
        rows,
        groups: totals.slice(offset, offset + pageSize),
        total,
        more: total > offset + pageSize
    };
}

export async function recentActivity(db: Db, id: string, actor: Actor) {
    const projectId = new ObjectId(id);
    const p = await projectLibraryCollections(db).projects.findOne(
        { _id: projectId },
        { projection: { createdBy: 1, collaborators: 1 } }
    );
    if (!p || !canInspect(actor, p)) return [];
    const events = await operationsCollections(db)
        .audits.find(
            {
                $or: [
                    { projectId: { $in: [projectId, id] } },
                    { resourceId: id, action: /^LIBRARY_/ }
                ]
            },
            {
                sort: { createdAt: -1 },
                limit: 20,
                projection: { actorId: 1, createdAt: 1, action: 1, outcome: 1, 'changes.field': 1 }
            }
        )
        .toArray();
    return events.map((e) => ({
        id: String(e._id),
        who: String(e.actorId ?? 'System'),
        when: Number(e.createdAt),
        action: String(e.action).replaceAll('_', ' ').toLowerCase(),
        field: String(e.changes?.field ?? ''),
        outcome: String(e.outcome ?? 'success')
    }));
}

export async function operationHistory(db: Db) {
    const events = await operationsCollections(db)
        .audits.aggregate([
            { $match: { action: 'LIBRARY_BATCH_RESULT' } },
            {
                $group: {
                    _id: { operation: '$resourceId', actor: '$actorId' },
                    when: { $max: '$createdAt' },
                    type: { $first: '$changes.type' },
                    field: { $first: '$changes.field' },
                    total: { $sum: '$changes.total' },
                    skipped: { $sum: { $size: { $ifNull: ['$changes.skipped', []] } } }
                }
            },
            { $sort: { when: -1 } },
            { $limit: 100 }
        ])
        .toArray();
    return events.map((e) => ({
        id: String(e._id.operation),
        who: String(e._id.actor),
        when: Number(e.when),
        action: String(e.type),
        field: String(e.field ?? ''),
        total: Number(e.total),
        skipped: Number(e.skipped)
    }));
}
