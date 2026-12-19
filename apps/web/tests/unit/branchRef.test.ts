import { afterEach, expect, test } from 'bun:test';

import { changeBranchRef } from '../../src/lib/workspaceClient';

const realFetch = globalThis.fetch;
afterEach(() => {
    globalThis.fetch = realFetch;
});

test('renaming and archiving send the tree version the person loaded, so a later change conflicts', async () => {
    const sent: { url: string; method?: string; body?: unknown }[] = [];
    // The server's tree has moved on to version 8 since the page loaded version 7.
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
        sent.push({ url, method: init?.method, body: init?.body && JSON.parse(String(init.body)) });
        const conflict = init?.method === 'PUT';
        return Response.json(conflict ? { error: 'Changed since loaded' } : { version: 8 }, {
            status: conflict ? 409 : 200
        });
    }) as typeof fetch;
    await expect(
        changeBranchRef('project:branch', { version: 7 }, { hidden: true })
    ).rejects.toThrow('Changed since loaded');
    expect(sent).toEqual([
        {
            url: '/api/projects/project/workspace/branches/branch/branch-ref',
            method: 'PUT',
            body: { version: 7, hidden: true }
        }
    ]);
});

test('nothing is sent before the branch has loaded', async () => {
    globalThis.fetch = (() => {
        throw Error('unexpected request');
    }) as unknown as typeof fetch;
    await expect(changeBranchRef('project:branch', undefined, { name: 'next' })).rejects.toThrow(
        'The branch has not loaded yet'
    );
});
