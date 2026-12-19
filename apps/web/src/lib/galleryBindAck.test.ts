import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BindWallRefused, bindFailureMessage, bindGalleryWallAndWait } from './galleryBindAck';
import type { BindWallFailure } from './types';

type Change = { wallId: string; bound: boolean; projectId?: string; commitId?: string };
type Result = { requestId: string; wallId: string; ok: boolean; reason?: BindWallFailure };

/** A Gallery socket stand-in: records what was sent and lets the test answer. */
function fakeClient(send: (message: { requestId: string; wallId: string }) => boolean | void) {
    const state = {
        onChange: null as ((change: Change) => void) | null,
        onResult: null as ((result: Result) => void) | null,
        subscribed: 0
    };
    return {
        state,
        client: {
            sendJSON: send,
            onWallBindingChanged: (callback: (change: Change) => void) => {
                state.onChange = callback;
                state.subscribed += 1;
                return () => void (state.subscribed -= 1);
            },
            onBindWallResult: (callback: (result: Result) => void) => {
                state.onResult = callback;
                state.subscribed += 1;
                return () => void (state.subscribed -= 1);
            }
        }
    };
}

const target = { wallId: 'wall-a', projectId: 'project-a', commitId: 'commit-a' };

test('gallery waits for the requested wall binding before opening a custom controller', async () => {
    const { client, state } = fakeClient((message) => {
        assert.equal(message.wallId, 'wall-a');
        return true;
    });
    let settled = false;
    const pending = bindGalleryWallAndWait(client, target).then(() => {
        settled = true;
    });
    state.onChange!({ wallId: 'wall-a', bound: true, projectId: 'project-a', commitId: 'older' });
    await Promise.resolve();
    assert.equal(settled, false);
    state.onChange!({
        wallId: 'wall-a',
        bound: true,
        projectId: 'project-a',
        commitId: 'commit-a'
    });
    await pending;
    assert.equal(state.subscribed, 0);
});

// GAL-20: the server answers a bind it refused, and the Gallery says why at once.
test('gallery reports the server’s reason as soon as a bind is refused', async () => {
    let requestId = '';
    const { client, state } = fakeClient((message) => {
        requestId = message.requestId;
        return true;
    });
    const pending = bindGalleryWallAndWait(client, target, 60_000);
    assert.ok(requestId);
    // Another request's answer is not this one's.
    state.onResult!({ requestId: 'other', wallId: 'wall-a', ok: false, reason: 'signage_owned' });
    state.onResult!({ requestId, wallId: 'wall-a', ok: false, reason: 'layout_mismatch' });
    await assert.rejects(
        pending,
        (error) => error instanceof BindWallRefused && error.reason === 'layout_mismatch'
    );
    assert.equal(state.subscribed, 0);
});

test('every refusal reads "Nothing changed, because …"', () => {
    assert.equal(
        bindFailureMessage('layout_mismatch', { columns: 16, rows: 4 }),
        'Nothing changed, because this wall needs a 16 × 4 presentation.'
    );
    assert.equal(
        bindFailureMessage('signage_owned'),
        'Nothing changed, because signage runs on this wall.'
    );
    assert.equal(
        bindFailureMessage('stale_binding'),
        'Nothing changed, because this release changed. Try again.'
    );
    assert.equal(bindFailureMessage(null), 'Nothing changed, because the wall did not respond.');
});

test('gallery reports a bind that was not sent to its socket', async () => {
    const { client, state } = fakeClient(() => false);
    await assert.rejects(bindGalleryWallAndWait(client, target), /Gallery connection is not ready/);
    assert.equal(state.subscribed, 0);
});

test('gallery waits for confirmation when sendJSON returns no status', async () => {
    // A socket that does not say whether it sent is not a refusal: the bind still lands.
    const { client, state } = fakeClient(() => {});
    const pending = bindGalleryWallAndWait(client, target, 60_000);
    state.onChange!({
        wallId: 'wall-a',
        bound: true,
        projectId: 'project-a',
        commitId: 'commit-a'
    });
    await pending;
    assert.equal(state.subscribed, 0);
});

test('gallery stops waiting when the server never answers', async () => {
    for (const send of [() => {}, () => true]) {
        const { client, state } = fakeClient(send);
        await assert.rejects(
            bindGalleryWallAndWait(client, target, 1),
            (error) => error instanceof BindWallRefused && error.reason === null
        );
        assert.equal(state.subscribed, 0);
    }
});
