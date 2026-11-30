import { afterEach, expect, test } from 'bun:test';

import { acceptUpload, readAcceptedUpload } from './acceptedUploads';
import { createUploadToken, revokeUploadToken, validateUploadToken } from './uploadTokens';

const originalNow = Date.now;

afterEach(() => {
    Date.now = originalNow;
});

test('an accepted upload finishes after its creation token expires, while new uploads are denied', () => {
    let now = 1_000_000;
    Date.now = () => now;
    const { token } = createUploadToken('project-1', 'editor@example.com');
    const actor = validateUploadToken(token);
    expect(actor).toEqual({ projectId: 'project-1', userEmail: 'editor@example.com' });
    const acceptance = acceptUpload('upload-1', actor!);

    now += 16 * 60 * 1000;
    expect(validateUploadToken(token)).toBeNull();
    expect(readAcceptedUpload('upload-1', acceptance)).toEqual(actor);
});

test('acceptance is bound to one Tus upload and rejects tampering', () => {
    const acceptance = acceptUpload('upload-1', {
        projectId: 'project-1',
        userEmail: 'editor@example.com'
    });
    expect(readAcceptedUpload('upload-2', acceptance)).toBeNull();
    expect(readAcceptedUpload('upload-1', `${acceptance}x`)).toBeNull();
    expect(readAcceptedUpload('upload-1', null)).toBeNull();
});

test('revoking a dialog token does not cancel an already accepted upload', () => {
    const { token } = createUploadToken('project-1', 'editor@example.com');
    const actor = validateUploadToken(token)!;
    const acceptance = acceptUpload('upload-1', actor);

    revokeUploadToken(token);
    expect(validateUploadToken(token)).toBeNull();
    expect(readAcceptedUpload('upload-1', acceptance)).toEqual(actor);
});
