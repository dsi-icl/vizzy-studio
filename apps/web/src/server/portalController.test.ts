import { afterEach, describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hasPortalController, portalControllerUrl, resolveControlUrl } from './portalController';

const PROJECT_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const CONFIGURED = 'https://demos.example/x/control';

const dirs: string[] = [];

async function controllerDir(html?: string): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'portal-controller-'));
    dirs.push(root);
    if (html !== undefined) {
        await mkdir(join(root, PROJECT_ID), { recursive: true });
        await writeFile(join(root, PROJECT_ID, 'controller.html'), html, 'utf8');
    }
    return root;
}

afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('hasPortalController', () => {
    test('an uploaded controller counts', async () => {
        assert.equal(await hasPortalController(PROJECT_ID, await controllerDir('<p>hi</p>')), true);
    });

    test('no file at all does not count', async () => {
        assert.equal(await hasPortalController(PROJECT_ID, await controllerDir()), false);
    });

    test('a file emptied after saving does not count', async () => {
        assert.equal(await hasPortalController(PROJECT_ID, await controllerDir('')), false);
    });

    test('whitespace left behind does not count', async () => {
        assert.equal(await hasPortalController(PROJECT_ID, await controllerDir('\n  \t\n')), false);
    });
});

describe('resolveControlUrl', () => {
    test('a configured URL beats an uploaded controller', async () => {
        assert.equal(
            await resolveControlUrl(PROJECT_ID, CONFIGURED, await controllerDir('<p>hi</p>')),
            CONFIGURED
        );
    });

    test('an uploaded controller is used when no URL is configured', async () => {
        assert.equal(
            await resolveControlUrl(PROJECT_ID, null, await controllerDir('<p>hi</p>')),
            portalControllerUrl(PROJECT_ID)
        );
    });

    test('an emptied upload leaves the built-in controller to take over', async () => {
        assert.equal(await resolveControlUrl(PROJECT_ID, null, await controllerDir('')), undefined);
    });

    test('neither leaves the built-in controller to take over', async () => {
        const empty = await controllerDir();
        assert.equal(await resolveControlUrl(PROJECT_ID, null, empty), undefined);
        assert.equal(await resolveControlUrl(PROJECT_ID, '   ', empty), undefined);
    });
});
