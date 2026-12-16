import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    customControlTarget,
    customRenderTarget,
    isCustomProject,
    withoutLegacyCustomUrls
} from './customProject';
// CUTOVER
const SERVE_WALL = '/serve/p1/screen';
const SERVE_CONTROL = '/serve/p1/control';

describe('isCustomProject', () => {
    test('a configured port makes a project custom', () => {
        assert.equal(isCustomProject({ customPort: 3008 }), true);
    });

    test('anything else is a normal project', () => {
        assert.equal(isCustomProject({ customPort: null }), false);
        assert.equal(isCustomProject({}), false);
    });
});
// CUTOVER
describe('customRenderTarget', () => {
    test('a migrated project renders through the gateway', () => {
        assert.equal(
            customRenderTarget(
                { customPort: 3008, customRenderUrl: 'https://demos/x/screen' },
                SERVE_WALL
            ),
            SERVE_WALL
        );
    });

    test('an unmigrated project keeps rendering from its own URL', () => {
        assert.equal(
            customRenderTarget({ customRenderUrl: 'https://demos/x/screen' }, SERVE_WALL),
            'https://demos/x/screen'
        );
    });

    test('a project with no custom render has no target', () => {
        assert.equal(customRenderTarget({}, SERVE_WALL), undefined);
        assert.equal(customRenderTarget({ customRenderUrl: '   ' }, SERVE_WALL), undefined);
        assert.equal(
            customRenderTarget({ customControlUrl: 'https://demos/x/control' }, SERVE_WALL),
            undefined
        );
    });
});

// CUTOVER
describe('customControlTarget', () => {
    test('a migrated project controls through the gateway', () => {
        assert.equal(customControlTarget({ customPort: 3008 }, SERVE_CONTROL), SERVE_CONTROL);
    });

    test('an unmigrated project keeps its own controller URL', () => {
        assert.equal(
            customControlTarget(
                { customControlUrl: 'https://demos/x/control?token=secret' },
                SERVE_CONTROL
            ),
            'https://demos/x/control?token=secret'
        );
    });
});

describe('withoutLegacyCustomUrls', () => {
    test('strips every pre-/serve demo URL from a migrated project', () => {
        const stored = {
            id: 'p1',
            name: 'Custom demo',
            customPort: 3008,
            customRenderUrl: 'https://demos/x/screen',
            customControlUrl: 'https://demos/x/control?token=secret',
            customRenderProxy: true
        };
        const projected = withoutLegacyCustomUrls(stored);

        assert.deepEqual(projected, { id: 'p1', name: 'Custom demo', customPort: 3008 });
        assert.equal(JSON.stringify(projected).includes('demos/x'), false);
    });

    test('keeps customPort so the client resolves customness the same way the server does', () => {
        const stored = { customPort: 3008, customRenderUrl: 'https://demos/x/screen' };
        assert.equal(isCustomProject(withoutLegacyCustomUrls(stored)), true);
    });

    // CUTOVER
    test('keeps the URLs an unmigrated project still renders from', () => {
        const stored = { id: 'p1', customRenderUrl: 'https://demos/x/screen' };
        assert.deepEqual(withoutLegacyCustomUrls(stored), stored);
    });

    test('leaves a non-custom project otherwise untouched', () => {
        const stored = { id: 'p2', name: 'Normal', tags: ['a'] };
        assert.deepEqual(withoutLegacyCustomUrls(stored), {
            id: 'p2',
            name: 'Normal',
            tags: ['a']
        });
    });
});
