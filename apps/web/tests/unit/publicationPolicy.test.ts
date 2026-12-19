import { describe, expect, test } from 'bun:test';

import {
    canPublishProject,
    canViewProjectAudits,
    evaluateAssetReadAccess
} from '../../src/lib/authz';
import { publishedMediaLookup } from '../../src/lib/publishedMedia';
import { canEditSlideshow } from '../../src/lib/signageAccess';

describe('independent account grants', () => {
    const creator = { email: 'owner@example.test', role: 'user' };
    const show = { createdBy: creator.email, collaborators: [] };
    test('publishing is the one grant an editor can hold', () => {
        for (const trustedPublisher of [true, false]) {
            const account = { ...creator, trustedPublisher };
            expect(canPublishProject(account)).toBe(trustedPublisher);
            expect(canViewProjectAudits(account)).toBe(false);
        }
    });
    test('an unknown role holding the grant cannot publish until they are a User (decisions 40 and 107)', () => {
        // Publishing needs edit rights; the server's project check and Studio share this rule.
        const unknown = { ...creator, role: 'superuser', trustedPublisher: true };
        expect(canPublishProject(unknown)).toBe(false);
        expect(canPublishProject({ ...unknown, role: 'user' })).toBe(true);
    });
    test('staff retain both grants and project audit access', () => {
        for (const role of ['admin', 'operator']) {
            const account = { ...creator, role, trustedPublisher: false };
            expect(canPublishProject(account)).toBe(true);
            expect(canEditSlideshow(account, show)).toBe(true);
            expect(canViewProjectAudits(account)).toBe(true);
        }
    });
});
describe('publication media selection', () => {
    function setup() {
        let loads = 0;
        const project = {
            visibility: 'public',
            heroImages: ['/api/assets/gallery.png'],
            stages: [
                { id: 'old', archivedAt: 12, publishedCommitId: 'prior' },
                { id: 'main', archivedAt: null, publishedCommitId: 'live' }
            ]
        };
        const publishedMedia = publishedMediaLookup(async (_id, commit) => {
            loads++;
            return [
                {
                    layers:
                        commit === 'live'
                            ? [
                                  {
                                      type: 'image',
                                      url: '/api/assets/first%20slide.jpg?size=1',
                                      deepZoom: { assetId: 'large', previewUrl: 'preview.webp' }
                                  },
                                  { type: 'video', url: 'clip.mp4', stillImage: 'poster.jpg' },
                                  {
                                      type: 'web',
                                      url: 'https://example.org/demo',
                                      stillImage: '/api/assets/example.webp'
                                  },
                                  { type: 'text', url: 'other.png' }
                              ]
                            : [{ type: 'image', url: 'old.jpg' }]
                }
            ];
        });
        const deps = {
            project: async () => project,
            canView: async () => true,
            wall: async () => null,
            publishedMedia
        };
        const read = (url: string, kind: 'file' | 'preview' | 'tiles' = 'file') =>
            evaluateAssetReadAccess(
                { id: 'large', projectId: 'p', url, previewUrl: 'preview.webp' },
                {},
                deps,
                kind
            );
        return { project, read, loads: () => loads };
    }
    test('covers, slide images, video, stills and Deep Zoom are usable', async () => {
        const { read } = setup();
        for (const file of [
            'gallery.png',
            'first slide.jpg',
            'clip.mp4',
            'poster.jpg',
            'example.webp'
        ])
            expect(await read(file)).toMatchObject({ allowed: true, public: true });
        expect(await read('first slide.jpg', 'tiles')).toMatchObject({
            allowed: true,
            public: true
        });
        expect(await read('original.png', 'preview')).toMatchObject({
            allowed: true,
            public: true
        });
        for (const file of ['other.png', 'original.png', 'draft.mp4', 'old.jpg'])
            expect(await read(file)).toMatchObject({ allowed: false });
    });
    test('concurrent readers share the immutable snapshot, publication changes apply immediately', async () => {
        const { project, read, loads } = setup();
        await Promise.all(Array.from({ length: 100 }, () => read('first slide.jpg', 'tiles')));
        expect(loads()).toBe(1);
        project.stages[1].publishedCommitId = 'replacement';
        expect(await read('first slide.jpg')).toMatchObject({ allowed: false });
        expect(await read('old.jpg')).toMatchObject({ allowed: true });
        project.visibility = 'private';
        expect(await read('old.jpg')).toMatchObject({ allowed: false });
        project.visibility = 'public';
        project.stages = [];
        expect(await read('gallery.png')).toMatchObject({ allowed: false });
    });
});
