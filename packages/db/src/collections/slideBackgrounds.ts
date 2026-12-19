import { type Db, type Document, ObjectId } from 'mongodb';

type Row = Record<string, unknown>;

const STYLES = ['solid', 'waves', 'particle', 'i-pattern'] as const;
type Style = (typeof STYLES)[number];
const text = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : fallback;
const number = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value)
        ? Math.min(max, Math.max(min, value))
        : fallback;

/**
 * The built-in background a retired background-style layer described (decision 88). The defaults
 * are the ones that layer kind used.
 */
export function backgroundFromLayer(layer: Row) {
    return {
        kind: 'builtin' as const,
        style: STYLES.includes(layer.backgroundType as Style)
            ? (layer.backgroundType as Style)
            : 'i-pattern',
        backgroundColor: text(layer.backgroundColor, '#0a0a14'),
        atmosphereColor: text(layer.atmosphereColor, '#1a1a3a'),
        motifColor1: text(layer.motifColor1, '#2a1a4a'),
        motifColor2: text(layer.motifColor2, '#0a2a3a'),
        noiseSeed: Math.round(number(layer.noiseSeed, 0, 0, 9999)),
        speedFactor: number(layer.speedFactor, 1, 0, 20)
    };
}

/**
 * Moves a slide's background-style layer into its one background. A slide that already runs a
 * screen program keeps it; a hidden style layer is dropped.
 */
export function moveSlideBackground(slide: Row): { slide: Row; changed: boolean } {
    const layers = Array.isArray(slide.layers) ? (slide.layers as Row[]) : [];
    const styles = layers.filter((layer) => layer?.type === 'background');
    if (!styles.length) return { slide, changed: false };
    const shown = styles.find((layer) => (layer.config as Row | undefined)?.visible !== false);
    return {
        slide: {
            ...slide,
            layers: layers.filter((layer) => layer?.type !== 'background'),
            ...(slide.program || !shown ? {} : { program: backgroundFromLayer(shown) })
        },
        changed: true
    };
}

/**
 * The stored update that moves a commit's background-style layers into slide backgrounds, or null
 * when it has none. A rewritten working copy drops the canvas checkpoints of the slides it changed
 * and its undo history, so its canvas reseeds from the moved layers.
 */
export function moveCommitBackgrounds(doc: Document) {
    const slides = doc.content?.slides;
    if (!Array.isArray(slides)) return null;
    const changed = new Set<string>();
    const next = slides.map((slide: Row) => {
        const result = moveSlideBackground(slide);
        if (result.changed) changed.add(String(slide.id));
        return result.slide;
    });
    if (!changed.size) return null;
    const $set: Document = { 'content.slides': next };
    if (Array.isArray(doc.canvasCheckpoints))
        $set.canvasCheckpoints = (doc.canvasCheckpoints as { slideId: string }[]).filter(
            (checkpoint) => !changed.has(checkpoint.slideId)
        );
    return {
        slides: changed.size,
        update: {
            $set,
            ...(doc.canvasHistory !== undefined ? { $unset: { canvasHistory: '' } } : {})
        }
    };
}

export type MovedBackgrounds = {
    id: string;
    projectId: string;
    workingCopy: boolean;
    slides: number;
    /**
     * `moved`: rewritten in place. `kept`: published, pinned by a workspace release or bound to a
     * wall, so left exactly as it is. `copied`: a kept format head whose moved slides went into a
     * new working copy on top of it (`id` is that copy, `from` the kept head).
     */
    action: 'moved' | 'kept' | 'copied';
    from?: string;
};

/** Ids of commits that are or were published, pinned by a workspace release or bound to a wall. */
async function protectedCommits(db: Db) {
    const ids = new Set<string>();
    const add = (id: unknown) => {
        if (typeof id === 'string' || id instanceof ObjectId) ids.add(String(id));
    };
    for await (const project of db
        .collection('projects')
        .find({}, { projection: { 'stages.publishedCommitId': 1 } }))
        for (const stage of (project.stages ?? []) as Document[]) add(stage.publishedCommitId);
    for await (const row of db.collection('commits').find(
        {
            $or: [{ releaseArtifact: { $exists: true } }, { releaseNumber: { $exists: true } }]
        },
        { projection: { _id: 1 } }
    ))
        add(row._id);
    for await (const release of db
        .collection<{ _id: string }>('workspaceReleases')
        .find({}, { projection: { _id: 1 } }))
        add(release._id);
    for await (const wall of db
        .collection('walls')
        .find({ boundCommitId: { $nin: [null, ''] } }, { projection: { boundCommitId: 1 } }))
        add(wall.boundCommitId);
    return ids;
}

/**
 * The one-off move for decision 88, run by `apps/web/tools/move-slide-backgrounds.ts`: stored
 * commits with background-style layers get them as slide backgrounds instead. Readers accept only
 * the moved format. A commit that is or was published, is pinned by a workspace release or is
 * bound to a wall is never rewritten. When such a commit is a format's head, the next edit would
 * copy its old layers, so its moved slides go into a new working copy on top of it instead; other
 * kept commits are replaced by the next publish from their format's (moved) working copy. Dry run
 * unless `apply`; repeating it finds nothing left to move.
 */
export async function moveStoredBackgrounds(db: Db, apply: boolean): Promise<MovedBackgrounds[]> {
    const commits = db.collection('commits');
    const kept = await protectedCommits(db);
    const heads = new Map<string, { project: ObjectId; stage: string }>();
    for await (const project of db
        .collection('projects')
        .find({}, { projection: { 'stages.id': 1, 'stages.headCommitId': 1 } }))
        for (const stage of (project.stages ?? []) as Document[])
            if (stage.headCommitId)
                heads.set(String(stage.headCommitId), { project: project._id, stage: stage.id });
    const rows = await commits.find({ 'content.slides.layers.type': 'background' }).toArray();
    const moved: MovedBackgrounds[] = [];
    for (const row of rows) {
        const plan = moveCommitBackgrounds(row);
        if (!plan) continue;
        const id = String(row._id);
        const result = {
            id,
            projectId: String(row.projectId),
            workingCopy: row.isMutableHead === true,
            slides: plan.slides
        };
        if (!kept.has(id)) {
            // Only while the slides are as read, so an edit in between is not overwritten.
            if (apply) {
                const written = await commits.updateOne(
                    { _id: row._id, 'content.slides': row.content.slides },
                    plan.update
                );
                if (!written.modifiedCount) continue;
            }
            moved.push({ ...result, action: 'moved' });
            continue;
        }
        moved.push({ ...result, action: 'kept' });
        const head = heads.get(id);
        if (!head || row.isMutableHead === true) continue;
        const copy = {
            _id: new ObjectId(),
            projectId: row.projectId,
            stageId: row.stageId,
            parentId: row._id,
            ...(row.workspaceBranch ? { workspaceBranch: row.workspaceBranch } : {}),
            authorEmail: null,
            message: 'HEAD',
            content: { ...row.content, slides: plan.update.$set['content.slides'] },
            isAutoSave: false,
            isMutableHead: true,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            _version: row._version
        };
        if (apply) {
            await commits.insertOne(copy);
            // Only while the format still has this head.
            const pointed = await db.collection('projects').updateOne(
                {
                    _id: head.project,
                    stages: { $elemMatch: { id: head.stage, headCommitId: row._id } }
                },
                { $set: { 'stages.$.headCommitId': copy._id, updatedAt: Date.now() } }
            );
            if (!pointed.modifiedCount) {
                await commits.deleteOne({ _id: copy._id });
                continue;
            }
        }
        moved.push({
            ...result,
            id: apply ? String(copy._id) : id,
            workingCopy: true,
            action: 'copied',
            from: id
        });
    }
    return moved;
}
