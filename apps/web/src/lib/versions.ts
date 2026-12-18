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
};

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
    return commits
        .filter((c) => !c.isAutoSave)
        .map((c) => ({
            ...c,
            number: numbers.get(c.id) ?? null,
            branchName: c.workspaceBranch ? (c.sourceName ?? 'branch') : 'main',
            working: c.isMutableHead
        }))
        .sort(
            (a, b) =>
                Number(b.id === stage.headCommitId) - Number(a.id === stage.headCommitId) ||
                Number(b.updatedAt ?? b.createdAt) - Number(a.updatedAt ?? a.createdAt)
        );
}

/** "Version 7", or "Latest edits" for a working copy. */
export function versionName(v: Pick<Version, 'number' | 'working' | 'branchName'>) {
    if (v.number) return 'Version ' + v.number;
    return v.branchName === 'main' ? 'Latest edits' : 'Latest edits on ' + v.branchName;
}
