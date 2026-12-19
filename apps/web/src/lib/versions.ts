import type { PublicDoc } from '@repo/db/collections';
import type { CommitDocument, ProjectStage } from '@repo/db/documents';

export type Commit = PublicDoc<CommitDocument> & { sourceName?: string; pinnedBuild?: string };

export type Version = Commit & {
    /** Saved versions count up from 1 per format, oldest first. Working copies have none. */
    number: number | null;
    /** The branch the version belongs to, by name; 'main' when it has no branch. */
    branchName: string;
    /** The format's or a branch's working copy: never published (decision 91). */
    working: boolean;
    /** A working copy that differs from the version it was last saved as; false for versions. */
    unsaved: boolean;
};

/**
 * Whether a working copy holds edits its last saved version does not. Saving writes the same
 * slides and time to both, and every later edit moves the working copy's time on.
 */
function differs(head: Commit, byId: Map<string, Commit>) {
    const parent = head.parentId ? byId.get(head.parentId) : undefined;
    if (!parent || parent.isMutableHead || parent.isAutoSave) return true;
    if (Number(head.updatedAt ?? head.createdAt) <= Number(parent.createdAt)) return false;
    return JSON.stringify(head.content.slides) !== JSON.stringify(parent.content.slides);
}

/**
 * A format's versions, newest first: saved snapshots numbered per format, and the working copies
 * (the format's own and each branch's). Autosaves are not versions.
 */
export function versionsOf(
    commits: Commit[],
    stage: Pick<ProjectStage, 'headCommitId'>
): Version[] {
    const saved = commits
        .filter((c) => !c.isMutableHead && !c.isAutoSave)
        .sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
    const numbers = new Map(saved.map((c, i) => [c.id, i + 1]));
    const byId = new Map(commits.map((c) => [c.id, c]));
    return commits
        .filter((c) => !c.isAutoSave)
        .map((c) => ({
            ...c,
            number: numbers.get(c.id) ?? null,
            branchName: c.workspaceBranch ? (c.sourceName ?? 'branch') : 'main',
            working: c.isMutableHead,
            unsaved: c.isMutableHead && differs(c, byId)
        }))
        .sort(
            (a, b) =>
                Number(b.id === stage.headCommitId) - Number(a.id === stage.headCommitId) ||
                Number(b.updatedAt ?? b.createdAt) - Number(a.updatedAt ?? a.createdAt)
        );
}

/**
 * A format's published version, found among that format's own versions: each format numbers its
 * versions separately, so another format's list cannot name it.
 */
export function publishedVersion(
    stage: Pick<ProjectStage, 'headCommitId' | 'publishedCommitId'>,
    commits: Commit[] | undefined
): Version | undefined {
    if (!stage.publishedCommitId || !commits) return undefined;
    return versionsOf(commits, stage).find((v) => v.id === stage.publishedCommitId);
}

/**
 * "Release 3 (Version 7)" for a published version: the release number is stored on the server
 * when the version is first published, one sequence per format (decisions 41, 92). A version
 * published before numbers were stored and not yet backfilled shows its version name only.
 */
export function releaseName(
    v: Pick<Version, 'number' | 'working' | 'branchName' | 'releaseNumber'>
) {
    return v.releaseNumber
        ? 'Release ' + v.releaseNumber + ' (' + versionName(v) + ')'
        : versionName(v);
}

/** "Version 7", or "Shared draft" for a working copy (D8). */
export function versionName(v: Pick<Version, 'number' | 'working' | 'branchName'>) {
    if (v.number) return 'Version ' + v.number;
    return v.branchName === 'main' ? 'Shared draft' : 'Shared draft on ' + v.branchName;
}
