import { beforeEach, expect, mock, test } from 'bun:test';

import { auditStub, collectionsStub, uploadTokensStub } from './serverStubs';

// A branch's working copy is made from the commits and heads given; the database stays out
// (commits.workingCopy.db.test.ts checks the index itself).
const branch = 'a'.repeat(32);
let commits: Record<string, unknown>[] = [];
const project = {
    id: 'project',
    stages: [{ id: 'main-format', headCommitId: 'main-head' }, { id: 'new-format' }]
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
mock.module('../../src/server/collections', () =>
    collectionsStub({
        dbCol: {
            projects: { findById: async () => project },
            commits: {
                findByProjectStage: async (projectId: string, stageId: string) => {
                    await tick();
                    return commits.filter(
                        (c) => c.projectId === projectId && c.stageId === stageId
                    );
                },
                findById: async (id: string) => commits.find((c) => c.id === id) ?? null,
                // As the unique working-copy index does: the second insert gets the first copy.
                insertBranchWorkingCopy: async (doc: Record<string, unknown>) => {
                    await tick();
                    const existing = commits.find(
                        (c) =>
                            c.isMutableHead &&
                            c.projectId === doc.projectId &&
                            c.stageId === doc.stageId &&
                            c.workspaceBranch === doc.workspaceBranch
                    );
                    if (existing) return { commit: existing, created: false };
                    const commit = { ...doc, id: 'commit-' + commits.length };
                    commits.push(commit);
                    return { commit, created: true };
                }
            }
        },
        collections: { workspace: { heads: { findOne: async () => ({ _id: 'head' }) } } }
    })
);
const audits: string[] = [];
mock.module('../../src/server/audit', () => ({
    ...auditStub(),
    logAuditSuccess: async (entry: { action: string }) => void audits.push(entry.action)
}));
mock.module('../../src/lib/uploadTokens', uploadTokensStub);

const { openBranchHead } = await import('../../src/server/projects');

beforeEach(() => {
    audits.length = 0;
    commits = [
        {
            id: 'main-head',
            projectId: 'project',
            stageId: 'main-format',
            isMutableHead: true,
            content: { slides: [{ id: 's', order: 0, name: 'Intro', layers: [] }] }
        }
    ];
});

test('two openings at once make one working copy for the branch', async () => {
    const opened = await Promise.all([
        openBranchHead('project', 'main-format', branch, 'editor@test.local'),
        openBranchHead('project', 'main-format', branch, 'editor@test.local')
    ]);
    const copies = commits.filter((c) => c.workspaceBranch === branch);
    expect(copies).toHaveLength(1);
    expect(opened).toEqual([copies[0]!.id as string, copies[0]!.id as string]);
    expect(audits.filter((a) => a === 'BRANCH_HEAD_CREATED')).toHaveLength(1);
});

test("a branch's copy of a format main has not edited yet starts with Slide 1", async () => {
    const id = await openBranchHead('project', 'new-format', branch, 'editor@test.local');
    const copy = commits.find((c) => c.id === id) as { content: { slides: { name: string }[] } };
    expect(copy.content.slides.map((s) => s.name)).toEqual(['Slide 1']);
});
