import { hasPermission } from '@repo/db/permissions';

/**
 * Ending what a wall shows without asking the room (decision 102). Operators and administrators
 * clear a wall from its page; only an administrator stops a presentation from Studio to show their
 * own project there. Both name the wall and who is presenting before they confirm, end exactly the
 * presentation they were shown, and are recorded in Activity with who stopped whose presentation.
 * A wall a signage loop plays is the operators' to manage, so neither path ends it.
 */
export type StopPath = 'wall' | 'studio';

export interface Presenter {
    wallId: string;
    wallName: string;
    /** The binding shown: the stop ends this one only. */
    revision: number;
    source: 'live' | 'gallery';
    projectId: string;
    projectName: string | null;
    /** Who presents from Studio; a Gallery presentation is the room's, with no one person. */
    presenterEmail: string | null;
    presenterName: string | null;
}

export interface WallForStop {
    wallId: string;
    name?: string | null;
    boundSource?: 'live' | 'gallery' | 'signage' | null;
    boundProjectId?: string | null;
    bindingRevision?: number | null;
}

export interface StopSources {
    wall(wallId: string): Promise<WallForStop | null>;
    liveOwner(wallId: string, revision: number): Promise<string | null>;
    personName(email: string): Promise<string | null>;
    projectName(projectId: string): Promise<string | null>;
    playsSignage(wallId: string): Promise<boolean>;
    release(wallId: string, revision: number): Promise<boolean>;
    record(entry: {
        actorId: string;
        wallId: string;
        projectId: string;
        changes: {
            via: StopPath;
            roomAsked: false;
            source: Presenter['source'];
            presenter: string;
            presenterName: string | null;
        };
    }): Promise<void>;
}

type Actor = { email?: string | null; role?: string | null } | null | undefined;

export class PresentationStopRefused extends Error {}

/** Who may take each path: the wall page for whoever manages walls, Studio's for administrators. */
export function mayStopPresentation(actor: Actor, via: StopPath): boolean {
    if (!actor?.email) return false;
    if (via === 'studio') return actor.role === 'admin';
    return hasPermission(actor, 'walls.manage');
}

const SIGNAGE = 'Remove this wall from its enabled slideshow before unbinding it';
const CHANGED = 'Wall binding changed. Refresh and try again.';

/** What the wall shows and who presents it, or null when it shows nothing a stop may end. */
export async function presenterOf(wallId: string, sources: StopSources): Promise<Presenter | null> {
    const wall = await sources.wall(wallId);
    if (!wall?.boundProjectId || !wall.boundSource || wall.boundSource === 'signage') return null;
    const revision = wall.bindingRevision ?? 0;
    const email =
        wall.boundSource === 'live' ? await sources.liveOwner(wall.wallId, revision) : null;
    const [projectName, presenterName] = await Promise.all([
        sources.projectName(wall.boundProjectId),
        email ? sources.personName(email) : Promise.resolve(null)
    ]);
    return {
        wallId: wall.wallId,
        wallName: wall.name?.trim() || wall.wallId,
        revision,
        source: wall.boundSource,
        projectId: wall.boundProjectId,
        projectName,
        presenterEmail: email,
        presenterName
    };
}

export async function stopPresentation(
    actor: Actor,
    input: { wallId: string; revision: number; via: StopPath },
    sources: StopSources
): Promise<Presenter> {
    if (!mayStopPresentation(actor, input.via)) throw new PresentationStopRefused('Forbidden');
    if (await sources.playsSignage(input.wallId)) throw new PresentationStopRefused(SIGNAGE);
    const presenter = await presenterOf(input.wallId, sources);
    if (!presenter || presenter.revision !== input.revision) throw new Error(CHANGED);
    if (!(await sources.release(presenter.wallId, presenter.revision))) throw new Error(CHANGED);
    await sources.record({
        actorId: actor!.email!,
        wallId: presenter.wallId,
        projectId: presenter.projectId,
        changes: {
            via: input.via,
            roomAsked: false,
            source: presenter.source,
            presenter: presenter.presenterEmail ?? 'gallery',
            presenterName: presenter.presenterName
        }
    });
    return presenter;
}
