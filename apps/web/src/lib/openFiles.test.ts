import { describe, expect, test } from 'bun:test';

import {
    clearDirty,
    closeTab,
    keepTabs,
    markDirty,
    openFilesOf,
    openTab,
    rememberView
} from './openFiles';

describe('open files', () => {
    test('opening adds a tab after the one shown, or focuses it', () => {
        openTab('p1', 'a.ts');
        openTab('p1', 'b.ts');
        openTab('p1', 'a.ts');
        openTab('p1', 'c.ts');
        expect(openFilesOf('p1')).toMatchObject({ tabs: ['a.ts', 'c.ts', 'b.ts'], active: 'c.ts' });
    });

    test('closing the shown tab shows a neighbour and forgets that file', () => {
        openTab('p2', 'a.ts');
        openTab('p2', 'b.ts');
        rememberView('p2', 'b.ts', { anchor: 3, head: 3, scrollTop: 40 });
        markDirty('p2', 'b.ts');
        expect(closeTab('p2', 'b.ts')).toBe('a.ts');
        expect(openFilesOf('p2')).toEqual({ tabs: ['a.ts'], active: 'a.ts', views: {}, dirty: [] });
        expect(closeTab('p2', 'a.ts')).toBe('');
    });

    test('working copies keep their own tabs, and a saved version clears the dirty marks', () => {
        openTab('p3', 'a.ts');
        openTab('p3:branch', 'b.ts');
        markDirty('p3', 'a.ts');
        expect(openFilesOf('p3').tabs).toEqual(['a.ts']);
        expect(openFilesOf('p3:branch').tabs).toEqual(['b.ts']);
        clearDirty('p3');
        expect(openFilesOf('p3').dirty).toEqual([]);
    });

    test('tabs of files that no longer exist are dropped', () => {
        openTab('p4', 'gone.ts');
        openTab('p4', 'kept.ts');
        keepTabs('p4', (path) => path === 'kept.ts');
        expect(openFilesOf('p4')).toMatchObject({ tabs: ['kept.ts'], active: 'kept.ts' });
    });
});
