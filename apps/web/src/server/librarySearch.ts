import { projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type AnyBulkWriteOperation, type Db, type Document } from 'mongodb';

import type { StaffFilters, SearchHit } from '../lib/projectLibrary';
import { ocrEligible } from './imageTextPolicy';
export type Actor = { email: string; role?: string | null };
export const literal = (term: string) =>
    new RegExp(term.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'), 'i');
type Slide = { id: string; name?: string; layers?: Document[] };
type Entry = { slideId: string; title: string; media: string[]; text: string };
const entities: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    nbsp: ' ',
    quot: '"',
    apos: "'"
};
// Plain text only. Never render the stored HTML or load linked media.
function plain(html: string) {
    return html
        .replace(/<(?:br\b|\/(?:p|div|li)\b)[^>]*>/gi, ' ')
        .replace(/<[^>]*>/g, '')
        .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (original, key: string) => {
            if (!key.startsWith('#'))
                return Object.hasOwn(entities, key) ? entities[key]! : original;
            const code = Number(key.slice(1).replace(/^x/i, '0x'));
            return code <= 0x10ffff ? String.fromCodePoint(code) : original;
        });
}
function mediaKey(url: unknown) {
    if (typeof url !== 'string' || /^\s*(?:data|blob):/i.test(url)) return '';
    if (/^https?:/i.test(url)) {
        try {
            const path = new URL(url).pathname;
            if (path.startsWith('/api/assets/')) return path.slice('/api/assets/'.length);
        } catch {
            return '';
        }
    }
    return url.split(/[?#]/)[0]?.replace(/^\/api\/assets\//, '') ?? '';
}
function filename(url: string) {
    const part = url.split('/').pop() ?? '';
    try {
        return decodeURIComponent(part);
    } catch {
        return part;
    }
}
// Lexical is canonical for structured text, with HTML for legacy layers.
function layerText(layer: Document) {
    if (typeof layer.textState === 'string') {
        try {
            const root = JSON.parse(layer.textState)?.root;
            if (Array.isArray(root?.children)) {
                const parts: string[] = [];
                const pending = [root];
                while (pending.length) {
                    const node = pending.pop();
                    if (typeof node?.text === 'string') parts.push(node.text);
                    if (node?.type === 'linebreak' || node?.type === 'paragraph') parts.push(' ');
                    if (Array.isArray(node?.children))
                        for (let i = node.children.length - 1; i >= 0; i--)
                            pending.push(node.children[i]);
                }
                if (parts.join('').trim()) return parts.join('');
            }
        } catch {
            /* Some older commits have only a rendered text layer. */
        }
    }
    return typeof layer.textHtml === 'string' ? plain(layer.textHtml) : '';
}
function extract(slides: Slide[]): Entry[] {
    return slides
        .filter((s) => s?.id)
        .map((s) => {
            const parts = [s.name];
            const media: string[] = [];
            for (const layer of s.layers ?? []) {
                if (layer.type === 'text') parts.push(layerText(layer));
                if (layer.type === 'image' || layer.type === 'video') {
                    const urls = [mediaKey(layer.url), mediaKey(layer.stillImage)].filter(Boolean);
                    media.push(...urls);

                    parts.push(layer.caption, layer.name, ...urls.map(filename));
                }
            }
            return {
                slideId: s.id,
                media,
                title: s.name || 'Untitled slide',
                text: parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
            };
        });
}
type Ref = { project: string; stage: string; version: 'draft' | 'published'; editable: boolean };
type Header = { _id: ObjectId; projectId: ObjectId; stamp: string; slides?: Entry[] };
// Recheck the source stamp even for mutable heads. A concurrent stale
// writer cannot satisfy the next lookup for a newer version.
export async function projection(db: Db, refs: Map<string, Ref>) {
    const { commits, search } = projectLibraryCollections(db);
    const stamp = {
        $concat: [
            'v4',
            ...['updatedAt', 'contentRevision', '_version'].flatMap((k) => [
                ':',
                { $toString: { $ifNull: ['$' + k, 0] } }
            ])
        ]
    };
    const headers = [
        { $match: { _id: { $in: [...refs.keys()].map((id) => new ObjectId(id)) } } },
        { $project: { stamp, projectId: 1 } }
    ];
    const join = [
        ...headers,
        {
            $lookup: {
                from: search.collectionName,
                localField: '_id',
                foreignField: '_id',
                as: 'index'
            }
        },
        { $set: { index: { $first: '$index' } } }
    ];
    const stale = await commits
        .aggregate<Header>([
            ...headers,
            {
                $lookup: {
                    from: search.collectionName,
                    localField: '_id',
                    foreignField: '_id',
                    pipeline: [{ $project: { stamp: 1 } }],
                    as: 'index'
                }
            },
            { $set: { index: { $first: '$index' } } },
            { $match: { $expr: { $ne: ['$index.stamp', '$stamp'] } } },
            { $project: { _id: 1 } }
        ])
        .toArray();
    if (stale.length) {
        // Expire orphaned projections without hooking into commit or cluster writes.
        await search.createIndex({ indexedAt: 1 }, { expireAfterSeconds: 7 * 86400 });
        const writes: AnyBulkWriteOperation<Document>[] = [];
        const source = commits.aggregate<Header & { content: { slides: Slide[] } }>(
            [
                { $match: { _id: { $in: stale.map((s) => s._id) } } },
                { $project: { stamp, projectId: 1, 'content.slides': 1 } }
            ],
            { batchSize: 8 }
        );
        for await (const c of source) {
            if (String(c.projectId) !== refs.get(String(c._id))?.project) continue;
            const slides = extract(c.content?.slides ?? []);
            writes.push({
                replaceOne: {
                    filter: { _id: c._id },
                    replacement: { stamp: c.stamp, slides, indexedAt: new Date() },
                    upsert: true
                }
            });
            if (writes.length === 16) await search.bulkWrite(writes.splice(0), { ordered: false });
        }
        if (writes.length) await search.bulkWrite(writes, { ordered: false });
    }
    return join;
}
async function findHits(
    db: Db,
    refs: Map<string, Ref>,
    term: RegExp,
    media: Map<string, { name: string; project: string | null; ocr?: boolean }>,
    results: Map<string, SearchHit[]>,
    imagesOnly: boolean
) {
    const { commits } = projectLibraryCollections(db);
    const join = await projection(db, refs);
    const keys = [...media.keys()];
    const matches = commits.aggregate<Header>([
        ...join,
        {
            $match: {
                $expr: { $eq: ['$index.stamp', '$stamp'] },
                $or: [{ 'index.slides.text': term }, { 'index.slides.media': { $in: keys } }]
            }
        },
        {
            $project: {
                projectId: 1,
                slides: {
                    $filter: {
                        input: '$index.slides',
                        as: 'slide',
                        cond: {
                            $or: [
                                { $regexMatch: { input: '$$slide.text', regex: term } },
                                {
                                    $gt: [
                                        {
                                            $size: {
                                                $setIntersection: [
                                                    '$$slide.media',
                                                    { $literal: keys }
                                                ]
                                            }
                                        },
                                        0
                                    ]
                                }
                            ]
                        }
                    }
                }
            }
        }
    ]);
    for await (const c of matches) {
        const commitId = String(c._id);
        const ref = refs.get(commitId);
        if (!ref || String(c.projectId) !== ref.project) continue;
        const hits = results.get(ref.project) ?? [];
        for (const s of c.slides ?? []) {
            if (hits.length >= 8) break;
            const asset = s.media
                .map((key) => media.get(key))
                .find((a) => a && (a.project === null || a.project === ref.project));
            if (imagesOnly && !asset?.ocr) continue;
            if (!asset && !term.test(s.text)) continue;
            const body = asset?.ocr ? asset.name : asset ? s.text + ' · ' + asset.name : s.text;
            const start = Math.max(0, body.search(term) - 55);
            hits.push({
                stage: ref.stage,
                imageText: asset?.ocr,
                version: ref.version,
                editable: ref.editable,
                commitId,
                slideId: s.slideId,
                title: s.title,
                snippet:
                    (start ? '…' : '') +
                    body.slice(start, start + 200) +
                    (body.length > start + 200 ? '…' : '')
            });
        }
        if (hits.length) results.set(ref.project, hits);
    }
}
export async function contentMatches(db: Db, actor: Actor, f: StaffFilters) {
    const hits = new Map<string, SearchHit[]>();
    if (!f.q || f.scope === 'metadata' || f.scope === 'notes') return hits;
    const term = literal(f.q);
    // Resolve names at query time so renames, visibility and removals apply immediately.
    const media = new Map<string, { name: string; project: string | null; ocr?: boolean }>();
    const { assets: records, imageText } = projectLibraryCollections(db);
    // Bound the per-result payload even when a short query hits many posters.
    const recognized = await imageText
        .aggregate<{ _id: ObjectId; stamp: string; text: string }>([
            { $match: { text: term } },
            { $set: { hit: { $regexFind: { input: '$text', regex: term } } } },
            {
                $project: {
                    stamp: 1,
                    text: {
                        $substrCP: ['$text', { $max: [0, { $subtract: ['$hit.idx', 55] }] }, 260]
                    }
                }
            }
        ])
        .toArray();
    const byId = new Map(recognized.map((row) => [String(row._id), row]));
    const imagesOnly = f.scope === 'images';
    if (imagesOnly && !recognized.length) return hits;
    const assets = records.find(
        {
            $or: [
                ...(imagesOnly ? [] : [{ name: term }]),
                { _id: { $in: recognized.map((r) => r._id) } }
            ],
            deletedAt: null,
            hidden: { $ne: true }
        },
        {
            projection: {
                url: 1,
                previewUrl: 1,
                deepZoom: 1,
                deepZoomJobId: 1,
                mimeType: 1,
                name: 1,
                projectId: 1,
                public: 1,
                updatedAt: 1,
                size: 1,
                sizes: 1,
                _version: 1
            }
        }
    );
    for await (const a of assets) {
        const row = byId.get(String(a._id));
        const ocr = !!row && ocrEligible(a) && row.stamp === imageTextStamp(a);
        if (!ocr && (imagesOnly || !term.test(a.name))) continue;
        for (const key of [mediaKey(a.url), mediaKey(a.previewUrl)])
            if (key)
                media.set(key, {
                    ocr,
                    name: ocr ? row!.text : a.name,
                    project: a.public ? null : String(a.projectId)
                });
    }

    if (imagesOnly && !media.size) return hits;
    for await (const refs of revisionGroups(db, actor, f))
        await findHits(db, refs, term, media, hits, imagesOnly);
    return hits;
}
export function assetStamp(a: Document) {
    return JSON.stringify(['eng-v1', a.url, a.previewUrl, a.updatedAt, a.size, a._version]);
}
// Image text can come from a stored variant, so its stamp also covers the recorded widths.
// The version changed when large originals started being read from their variants.
export function imageTextStamp(a: Document) {
    return JSON.stringify([
        'eng-v2',
        a.url,
        a.previewUrl,
        Array.isArray(a.sizes) ? a.sizes : null,
        a.updatedAt,
        a.size,
        a._version
    ]);
}
export async function* revisionGroups(db: Db, actor: Actor, f: StaffFilters, ids?: string[]) {
    const admin = actor.role === 'admin';
    const projects = projectLibraryCollections(db).projects.find(
        {
            ...(ids ? { _id: { $in: ids.map((id) => new ObjectId(id)) } } : {}),
            deletedAt: f.archived ? { $ne: null } : null,
            ...(admin ? {} : { 'collaborators.email': actor.email })
        },
        { projection: { stages: 1, headCommitId: 1, publishedCommitId: 1, collaborators: 1 } }
    );
    let refs = new Map<string, Ref>();
    for await (const p of projects) {
        const edit =
            admin ||
            p.collaborators?.some(
                (c: Document) => c.email === actor.email && ['owner', 'editor'].includes(c.role)
            );
        for (const stage of p.stages?.length ? p.stages : [p]) {
            if (stage.archivedAt) continue;
            for (const version of ['draft', 'published'] as const) {
                if (f.scope && f.scope !== 'images' && f.scope !== version) continue;
                const id = String(
                    version === 'draft' ? stage.headCommitId : stage.publishedCommitId
                );
                if (!ObjectId.isValid(id) || refs.has(id)) continue;
                refs.set(id, {
                    project: String(p._id),
                    stage: stage.name || stage.id || 'main',
                    version:
                        (!f.scope || f.scope === 'images') && id === String(stage.publishedCommitId)
                            ? 'published'
                            : version,
                    editable: !!edit && version === 'draft' && !f.archived
                });
            }
        }
        if (refs.size >= 200) {
            yield refs;
            refs = new Map<string, Ref>();
        }
    }
    if (refs.size) yield refs;
}
