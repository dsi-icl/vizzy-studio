import { expect, test } from 'bun:test';

import { publishedVersion, releaseName, type Commit } from '../../src/lib/versions';

const commit = (id: string, stageId: string, createdAt: number, extra: Partial<Commit> = {}) =>
    ({
        id,
        projectId: 'project',
        stageId,
        createdAt,
        isMutableHead: false,
        isAutoSave: false,
        content: { slides: [] },
        ...extra
    }) as unknown as Commit;

test("each format's release is named from that format's own versions", () => {
    const wide = [commit('w1', 'wide', 1), commit('w2', 'wide', 2, { releaseNumber: 1 })];
    const tall = [
        commit('t1', 'tall', 1),
        commit('t2', 'tall', 2),
        commit('t3', 'tall', 3, { releaseNumber: 2, workspaceBranch: 'b', sourceName: 'poster' })
    ];
    const wideStage = { headCommitId: null, publishedCommitId: 'w2' };
    const tallStage = { headCommitId: null, publishedCommitId: 't3' };
    expect(releaseName(publishedVersion(wideStage, wide)!)).toBe('Release 1 (Version 2)');
    const tallRelease = publishedVersion(tallStage, tall)!;
    expect(releaseName(tallRelease)).toBe('Release 2 (Version 3)');
    expect(tallRelease.branchName).toBe('poster');
    // Another format's list cannot name it, and nothing is named before the list loads.
    expect(publishedVersion(tallStage, wide)).toBeUndefined();
    expect(publishedVersion(tallStage, undefined)).toBeUndefined();
    expect(publishedVersion({ headCommitId: null, publishedCommitId: null }, tall)).toBeUndefined();
});
