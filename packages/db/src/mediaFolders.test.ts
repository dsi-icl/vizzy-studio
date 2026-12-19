/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import {
    FOLDER_PATH_MAX,
    canMoveFolder,
    cleanFolderPath,
    folderName,
    folderParent,
    folderTree,
    inFolder,
    isFolderPath,
    joinFolder,
    moveFolderPath,
    removeFolderPath
} from './mediaFolders';

describe('folder paths', () => {
    test('accept names joined by single slashes and refuse the rest', () => {
        expect(isFolderPath('photos')).toBe(true);
        expect(isFolderPath('photos/2026 summer')).toBe(true);
        for (const bad of ['', '/photos', 'photos/', 'a//b', ' a', 'a/ b', '.', 'a/..', 'a\\b'])
            expect(isFolderPath(bad)).toBe(false);
        expect(isFolderPath('a\u0007b')).toBe(false);
        expect(isFolderPath('x'.repeat(FOLDER_PATH_MAX))).toBe(true);
        expect(isFolderPath('x'.repeat(FOLDER_PATH_MAX + 1))).toBe(false);
    });

    test('tidy typed paths and split them', () => {
        expect(cleanFolderPath(' /photos // 2026 / ')).toBe('photos/2026');
        expect(cleanFolderPath('  ')).toBe('');
        expect(folderName('a/b/c')).toBe('c');
        expect(folderName('a')).toBe('a');
        expect(folderParent('a/b/c')).toBe('a/b');
        expect(folderParent('a')).toBe('');
        expect(joinFolder('', 'a')).toBe('a');
        expect(joinFolder('a/b', 'c')).toBe('a/b/c');
    });

    test('a folder holds itself and what is below it, never a sibling with the same start', () => {
        expect(inFolder('a', 'a')).toBe(true);
        expect(inFolder('a/b', 'a')).toBe(true);
        expect(inFolder('ab', 'a')).toBe(false);
        expect(inFolder('', 'a')).toBe(false);
        expect(inFolder(undefined, 'a')).toBe(false);
    });

    test('the tree adds ancestors once and puts parents before children', () => {
        expect(folderTree(['b/c', 'a', undefined, '', 'b/c', 'a b', 'a/z', 'B2/x'])).toEqual([
            'a',
            'a/z',
            'a b',
            'b',
            'b/c',
            'B2',
            'B2/x'
        ]);
    });
});

describe('rewriting paths', () => {
    test('rename and move rewrite the folder and everything below it only', () => {
        expect(moveFolderPath('a', 'a', 'x')).toBe('x');
        expect(moveFolderPath('a/b/c', 'a/b', 'x')).toBe('x/c');
        expect(moveFolderPath('a/b/c', 'a/b', 'a/y')).toBe('a/y/c');
        expect(moveFolderPath('a/bc', 'a/b', 'x')).toBe('a/bc');
        expect(moveFolderPath('z', 'a', 'x')).toBe('z');
        expect(moveFolderPath('a/b', 'a/b', 'x/y/b')).toBe('x/y/b');
    });

    test('a folder cannot move into itself or below itself', () => {
        expect(canMoveFolder('a', 'b')).toBe(true);
        expect(canMoveFolder('a/b', 'b')).toBe(true);
        expect(canMoveFolder('a', 'a')).toBe(false);
        expect(canMoveFolder('a', 'a/b')).toBe(false);
        expect(canMoveFolder('a', 'ab')).toBe(true);
        expect(canMoveFolder('a', '')).toBe(false);
    });

    test('removing a folder moves its files and folders up to its parent', () => {
        expect(removeFolderPath('a', 'a')).toBe('');
        expect(removeFolderPath('a/c', 'a')).toBe('c');
        expect(removeFolderPath('a/b', 'a/b')).toBe('a');
        expect(removeFolderPath('a/b/c/d', 'a/b')).toBe('a/c/d');
        expect(removeFolderPath('a/bc', 'a/b')).toBe('a/bc');
        expect(removeFolderPath('x', 'a')).toBe('x');
    });
});
