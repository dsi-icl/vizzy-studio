import { expect, test } from 'bun:test';

import { revealPlace } from './mediaReveal';

const project = 'p1';
const filed = { projectId: project, folder: 'Season/Summer' };
const unfiled = { projectId: project };
const shared = { projectId: 'library', public: true };

test('All media lists every file, so revealing one keeps All media', () => {
    expect(revealPlace(null, filed, project)).toBeNull();
    expect(revealPlace(null, unfiled, project)).toBeNull();
    expect(revealPlace(null, shared, project)).toBeNull();
});

test('a folder that lists the file, itself or a parent, stays', () => {
    expect(revealPlace('Season/Summer', filed, project)).toBe('Season/Summer');
    expect(revealPlace('Season', filed, project)).toBe('Season');
    expect(revealPlace('', unfiled, project)).toBe('');
});

test('a view that does not list the file opens the file’s own folder', () => {
    expect(revealPlace('', filed, project)).toBe('Season/Summer');
    expect(revealPlace('Winter', filed, project)).toBe('Season/Summer');
    expect(revealPlace('Season/Summer', unfiled, project)).toBe('');
    // A shared file shows only in All media.
    expect(revealPlace('Season', shared, project)).toBeNull();
});
