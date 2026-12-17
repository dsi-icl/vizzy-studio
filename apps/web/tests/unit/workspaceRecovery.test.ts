import { expect, test } from 'bun:test';

import { browserStorage } from '../../../../packages/ui/lib/browser-storage';
import { mergeDraft } from '../../src/lib/draftMerge';

test('independent lines merge in either order and preserve the last newline', () => {
    const base = 'one\ntwo\nthree';
    for (const [a, b, result] of [
        ['1\ntwo\nthree', 'one\ntwo\n3', '1\ntwo\n3'],
        ['two\nthree', 'one\ntwo\n3', 'two\n3'],
        ['zero\none\ntwo\nthree', 'one\ntwo\nthree\n', 'zero\none\ntwo\nthree\n'],
        ['1\ntwo\nthree', '1\ntwo\n3', '1\ntwo\n3']
    ]) {
        expect(mergeDraft(base, a, b)).toBe(result);
        expect(mergeDraft(base, b, a)).toBe(result);
    }
});
test('ambiguous insertions, overlapping deletions and large changes require manual review', () => {
    expect(mergeDraft('a\n', 'x\na\n', 'y\na\n')).toBeUndefined();
    expect(mergeDraft('a\nb\nc\n', 'a\n', 'a\nB\nc\n')).toBeUndefined();
    expect(mergeDraft('x\n'.repeat(900), 'local', 'remote')).toBeUndefined();
    expect(mergeDraft('one', 'two', 'two')).toBe('two');
    expect(mergeDraft('one', 'two', 'one')).toBe('two');
});

test('storage upgrades raw values exactly once and preserves newer schemas', () => {
    const values = new Map([
        ['theme', 'dark'],
        ['vizzy:browser:example', 'v9:future']
    ]);
    const storage = browserStorage('localStorage', () => ({
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
            values.set(key, value);
        },
        removeItem: (key) => {
            values.delete(key);
        }
    }));
    expect(storage.getItem('theme')).toBe('dark');
    expect(storage.getItem('theme')).toBe('dark');
    expect(values.get('theme')).toBe('dark');
    expect(values.get('vizzy:browser:theme')).toBe('v1:dark');
    storage.removeItem('theme');
    expect(storage.getItem('theme')).toBeNull();
    expect(storage.getItem('example')).toBeNull();
    storage.setItem('example', 'replace');
    storage.removeItem('example');
    expect(values.get('vizzy:browser:example')).toBe('v9:future');
});
