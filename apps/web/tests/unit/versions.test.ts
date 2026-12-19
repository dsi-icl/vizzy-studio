import { expect, test } from 'bun:test';

import { versionsOf, type Commit } from '../../src/lib/versions';

const slides = [{ id: 's1', order: 0, name: 'Slide 1', layers: [] }];
const commit = (over: Partial<Commit>) =>
    ({
        projectId: 'p',
        stageId: 'main',
        parentId: null,
        authorEmail: 'e@x.test',
        message: '',
        content: { slides },
        isAutoSave: false,
        isMutableHead: false,
        createdAt: 1000,
        updatedAt: 1000,
        ...over
    }) as Commit;

test('the working copy is unsaved only when it differs from the version it was saved as', () => {
    const saved = commit({ id: 'v1', createdAt: 2000, updatedAt: 2000 });
    const head = commit({ id: 'h', isMutableHead: true, parentId: 'v1', updatedAt: 2000 });
    const stage = { headCommitId: 'h' };
    expect(versionsOf([saved, head], stage).find((v) => v.id === 'h')!.unsaved).toBe(false);

    const edited = {
        ...head,
        updatedAt: 3000,
        content: { slides: [{ ...slides[0]!, name: 'Title' }] }
    };
    expect(versionsOf([saved, edited], stage).find((v) => v.id === 'h')!.unsaved).toBe(true);

    const fresh = commit({ id: 'h', isMutableHead: true });
    expect(versionsOf([fresh], stage)[0]!.unsaved).toBe(true);
});
