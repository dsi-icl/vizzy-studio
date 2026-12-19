import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ObjectId } from 'mongodb';
import { chromium } from 'playwright';

import { scaffold } from '../src/lib/workspace';
import { commitFiles, forkSource } from '../src/server/workspace/git';
import { executionAvailable } from '../src/server/workspace/isolate';
import { repository, type WorkspaceDB } from '../src/server/workspace/store';

const origin = 'http://127.0.0.1:29339';
if (!process.env.VIZZY_TEST_MONGO) throw Error('Set a disposable replica set URI');
const uri = new URL(process.env.VIZZY_TEST_MONGO);
uri.pathname = '/vizzy_test_' + randomUUID().replaceAll('-', '');
const root = await mkdtemp(join(tmpdir(), 'workspace-http-'));
await mkdir(join(root, 'image-tiles'));
const archive = new Database(join(root, 'image-tiles', 'fixture.mbtiles'), { create: true });
archive.run(
    'CREATE TABLE tiles (zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB)'
);
archive.query('INSERT INTO tiles VALUES(1,1,1,?)').run(Buffer.from('RIFF0000WEBP'));
archive.close();
Object.assign(process.env, {
    NODE_ENV: 'test',
    SERVER_DATABASE_URL: uri.href,
    SERVER_CONFIG_ENCRYPTION_KEY: randomUUID(),
    SERVER_AUTH_SECRET: randomUUID(),
    VITE_BASE_URL: origin,
    APP_DATA_DIR: root,
    HOST: '127.0.0.1',
    PORT: '29339',
    VIZZY_CLUSTER_HOST: '127.0.0.1',
    VIZZY_CLUSTER_BIND: '127.0.0.1',
    BOOT_NETWORK_CHECK_ENABLED: 'false',
    ALLOWED_HOSTS: origin,
    TRUSTED_ORIGINS: origin
});
const { db } = await import('@repo/db');
const { auth } = await import('@repo/auth/auth');
const test = (await auth.$context).test;
const email = 'workspace@example.test';
const user = await test.saveUser(
    test.createUser({ email, name: 'Editor', role: 'admin', emailVerified: true })
);
const login = await test.login({ userId: user.id });
const cookies = login.cookies.map((c) => ({
    name: c.name.startsWith('__Secure-') ? c.name : '__Secure-' + c.name,
    value: c.value,
    secure: true,
    domain: '127.0.0.1',
    path: '/'
}));
const headers = {
    'x-vizzy-workspace': '1',
    'content-type': 'application/json',
    cookie: cookies.map((c) => c.name + '=' + c.value).join('; ')
};
const web = Bun.spawn(
    [
        process.execPath,
        '--no-env-file',
        process.argv[2] ?? join(import.meta.dir, '../.output/server/index.mjs')
    ],
    {
        cwd: root,
        env: { ...process.env, NODE_ENV: 'production' },
        stdout: 'ignore',
        stderr: 'inherit'
    }
);
const project = new ObjectId(),
    commit = new ObjectId();
const base = origin + '/api/projects/' + project + '/workspace/';
const projectGit = origin + '/api/projects/' + project + '/git';
const stage = 'default';
// Raw fixtures exercise the migration of legacy documents before any repository reads.
const legacyDatabase = db;
const collections = {
    audits: legacyDatabase.collection('audits'),
    projects: legacyDatabase.collection('projects'),
    commits: legacyDatabase.collection('commits'),
    walls: legacyDatabase.collection('walls'),
    runs: legacyDatabase.collection('workspaceRuns')
};
async function request(path: string, method = 'GET', body?: unknown, target = base) {
    const res = await fetch(target + path, { headers, method, body: JSON.stringify(body) });
    if (!res.ok) throw Error(path + ' ' + res.status + ' ' + (await res.text()).slice(0, 150));
    return res.json();
}
try {
    await collections.projects.insertOne({
        _id: project,
        _version: 2,
        name: 'Stage',
        visibility: 'private',
        tags: [],
        createdBy: email,
        collaborators: [{ email, role: 'owner' }],
        stages: [
            {
                id: stage,
                name: 'Main',
                order: 0,
                publishedCommitId: null,
                layout: { columns: 1, rows: 1, screenWidth: 1000, screenHeight: 600 }
            }
        ],
        defaultStageId: stage
    });
    await collections.commits.insertOne({
        _id: commit,
        _version: 3,
        projectId: project,
        stageId: stage,
        content: { slides: [] },
        message: 'Ready',
        isMutableHead: false,
        isAutoSave: false
    });
    for (let i = 0; i < 60; i++) {
        try {
            if ((await fetch(origin)).ok) break;
        } catch {}
        await Bun.sleep(500);
    }
    assert.equal((await fetch(base + 'tree')).status, 403);
    let tree = await request('tree');
    assert.equal(tree.version, 0);
    const element = scaffold('element', 'Clock');
    for (const [path, text] of [
        [element.path, element.text],
        [
            'server/index.ts',
            'export default (s,e)=>({count:(s.count||0)+1,received:s.received||e.commands[0]?.input})'
        ],
        ['server/functions/add.ts', 'export default n=>n+2'],
        ['tasks/refresh.ts', 'export default ()=>42']
    ]) {
        tree = await request('files/' + path, 'PUT', { text, version: tree.version });
    }
    assert.equal(tree.files.length, 4);
    assert.deepEqual((await request('settings')).value.schedules, {});
    const fixtures: WorkspaceDB = {
        client: db.client,
        heads: legacyDatabase.collection('workspaceHeads'),
        objects: legacyDatabase.collection('workspaceObjects'),
        access: legacyDatabase.collection('workspaceAccess')
    };
    const repo = repository(fixtures, null, String(project));
    await (
        await import('./workspace-access')
    ).checkWorkspaceAccess(collections, repo, base, headers);
    const before = await repo.head();
    const oldFile = await repo.entry(
        'vizzy.json',
        JSON.stringify({ version: 1, sdk: 1, schedules: { refresh: 120 } })
    );
    const legacy = await repo.save(before, { files: [...before.files, oldFile], dirty: true });
    await commitFiles(repo, legacy, 'Legacy source');
    tree = await request('tree');
    assert.equal(tree.dirty, false);
    assert.equal(tree.files.length, 4);
    assert.equal((await request('history')).length, 2);
    const migrated = await request('settings');
    assert.equal(migrated.value.schedules.refresh, 120);
    const change = { version: migrated.version, value: { sdk: 1, schedules: { refresh: 60 } } };
    await request('settings', 'PUT', change);
    assert.equal(
        (await fetch(base + 'settings', { headers, method: 'PUT', body: JSON.stringify(change) }))
            .status,
        409
    );
    assert.equal((await request('settings')).value.schedules.refresh, 60);
    console.log('Config migration, history preservation and revision conflict passed');
    assert.equal((await collections.projects.findOne({ _id: project }))?.workspaceVersion, 1);
    assert.equal(
        (
            await fetch(base + 'files/demo.ts', {
                method: 'PUT',
                headers,
                body: JSON.stringify({ text: 'x', version: 0 })
            })
        ).status,
        409
    );

    assert.deepEqual((await request('inputs')).inputs, []);
    const { setConfigValue } = await import('@repo/db/config');
    const configure = (url: string) =>
        setConfigValue({
            key: 'workspace-inputs.catalog',
            updatedBy: email,
            value: [{ name: 'ticker', url }]
        });
    await configure('https://example.invalid/bad');
    assert.equal((await fetch(base + 'inputs', { headers })).status, 503);
    assert.equal((await request('settings')).value.schedules.refresh, 60);
    await configure('wss://example.invalid/stream');
    assert.equal(
        (
            await fetch(base + 'inputs', {
                headers,
                method: 'PUT',
                body: JSON.stringify({ name: 'unlisted', enabled: true })
            })
        ).status,
        404
    );

    assert.deepEqual((await request('inputs')).inputs, [{ name: 'ticker', enabled: false }]);
    assert.equal(
        (await request('inputs', 'PUT', { name: 'ticker', enabled: true })).inputs[0].enabled,
        true
    );
    await configure('wss://example.invalid/changed');
    assert.equal((await request('inputs')).inputs[0].enabled, false);
    const access = await request('token', 'POST');
    const gitEnv = {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_COUNT: '2',
        GIT_CONFIG_KEY_0: 'http.extraHeader',
        GIT_CONFIG_VALUE_0:
            'Authorization: Basic ' + Buffer.from(email + ':' + access.token).toString('base64'),
        GIT_CONFIG_KEY_1: 'credential.helper',
        GIT_CONFIG_VALUE_1: ''
    };
    // A legacy project can be cloned without visiting Studio first.
    const blank = new ObjectId();
    const template = await collections.projects.findOne({ _id: project });
    assert.ok(template);
    const name = 'Tides "east"';
    await collections.projects.insertOne({
        ...template,
        _id: blank,
        name,
        authorOrganisation: 'Ocean group'
    });
    const remote = base.replace(String(project), String(blank));
    const starter = (path: string, method = 'GET') => request(path, method, undefined, remote);
    const gitUrl = origin + '/api/projects/' + blank + '/git';
    const discovery = gitUrl + '/info/refs?service=git-';
    assert.equal((await fetch(discovery + 'upload-pack')).status, 401);
    assert.equal((await fetch(remote + 'git/info/refs?service=git-upload-pack')).status, 404);
    const grant = await starter('token', 'POST');
    const authorization = 'Basic ' + Buffer.from(email + ':' + grant.token).toString('base64');
    assert.equal(
        (await fetch(discovery + 'receive-pack', { headers: { authorization } })).status,
        200
    );
    assert.equal((await starter('tree')).version, 0);
    const snapshots = await Promise.all(
        ['first', 'second'].map(async (folder) => {
            const dir = join(root, folder);
            const proc = Bun.spawn(['git', 'clone', '--quiet', gitUrl, dir], {
                env: { ...gitEnv, GIT_CONFIG_VALUE_0: 'Authorization: ' + authorization },
                stderr: 'inherit'
            });
            assert.equal(await proc.exited, 0);
            const read = (file: string) => Bun.file(join(dir, file)).text();
            assert.ok((await read('elements/Welcome.tsx')).includes(JSON.stringify(name)));
            assert.ok((await read('vite.config.ts')).includes('@dsi-icl/vizzy-sdk/vite'));
            const sdk = JSON.parse(await read('package.json')).devDependencies[
                '@dsi-icl/vizzy-sdk'
            ];
            assert.equal(new URL(sdk).origin, origin);
            assert.ok((await fetch(sdk)).ok);
            return (await read('.git/refs/heads/main')).trim();
        })
    );
    if (process.env.TEST_WORKSPACE_ONBOARDING === '1') {
        const cwd = join(root, 'first');
        // Install the actual SDK served by this gateway, with a fresh package cache.
        const install = Bun.spawn([process.execPath, 'install', '--ignore-scripts'], {
            cwd,
            env: { ...process.env, BUN_INSTALL_CACHE_DIR: join(root, 'install-cache') },
            stdout: 'inherit',
            stderr: 'inherit'
        });
        assert.equal(await install.exited, 0);
        const node = Bun.spawnSync(['node', '-p', 'process.execPath']).stdout.toString().trim();
        const preview = Bun.spawn(
            [
                node,
                '--input-type=module',
                '-e',
                `
import {createServer} from 'vite';
import {writeFile} from 'node:fs/promises';
const server=await createServer({server:{host:'127.0.0.1',port:0}});
await server.listen();
await writeFile('.preview-url',server.resolvedUrls.local[0]);
`
            ],
            { cwd, stderr: 'inherit', stdout: 'inherit' }
        );
        try {
            const address = Bun.file(join(cwd, '.preview-url'));
            for (let i = 0; i < 150 && !(await address.exists()) && preview.exitCode === null; i++)
                await Bun.sleep(100);
            const url = await Bun.file(join(cwd, '.preview-url')).text();
            const browser = await chromium.launch();
            try {
                const page = await browser.newPage();
                page.setDefaultTimeout(15000);
                for (const route of ['', 'wall']) {
                    await page.goto(new URL(route, url).href);
                    const frame = page
                        .locator(route ? '#view iframe' : '#wall iframe')
                        .first()
                        .contentFrame();
                    await frame.getByText(name, { exact: true }).waitFor();
                    await frame.getByText('Ocean group', { exact: true }).waitFor();
                }
                console.log(
                    'PASS first clone installed the served SDK and rendered project metadata in Vite'
                );
            } finally {
                await browser.close();
            }
        } finally {
            preview.kill();
            await preview.exited;
        }
    }
    const seeded = await starter('tree');
    assert.equal(seeded.version, 1);
    assert.deepEqual(snapshots, [seeded.commit, seeded.commit]);
    assert.equal((await starter('history')).length, 1);
    assert.equal(
        await collections.audits.countDocuments({
            projectId: blank,
            action: 'workspace.initialize',
            actorId: 'user:' + email,
            outcome: 'success'
        }),
        1
    );
    for (const mode of ['draft', 'named']) {
        const target = new ObjectId();
        await collections.projects.insertOne({ ...template, _id: target });
        const url = base.replace(String(project), String(target));
        const { token } = await request('token', 'POST', undefined, url);
        const authHeader = 'Basic ' + Buffer.from(email + ':' + token).toString('base64');
        if (mode === 'draft') {
            await request('files/hello.ts', 'PUT', { text: 'export default 1', version: 0 }, url);
        } else {
            const push = Bun.spawn(
                [
                    'git',
                    'push',
                    '--quiet',
                    origin + '/api/projects/' + target + '/git',
                    'HEAD:refs/heads/feat/tides'
                ],
                {
                    cwd: join(root, 'first'),
                    env: { ...gitEnv, GIT_CONFIG_VALUE_0: 'Authorization: ' + authHeader },
                    stderr: 'inherit'
                }
            );
            assert.equal(await push.exited, 0);
        }
        const treeBefore = await request('tree', 'GET', undefined, url);
        assert.equal(treeBefore.commit, '');
        assert.equal(
            (
                await fetch(
                    origin + '/api/projects/' + target + '/git/info/refs?service=git-upload-pack',
                    {
                        headers: { authorization: authHeader }
                    }
                )
            ).status,
            200
        );
        assert.deepEqual(await request('tree', 'GET', undefined, url), treeBefore);
        assert.equal(
            (
                await fetch(url + 'initialize', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ version: treeBefore.version })
                })
            ).status,
            409
        );
    }
    console.log('Draft and named-branch first projects retained their original source');
    console.log('Concurrent initial clones share a single starter commit');
    const clone = Bun.spawn(['git', 'clone', '--quiet', projectGit, join(root, 'repo')], {
        env: gitEnv,
        stdout: 'ignore',
        stderr: 'pipe'
    });
    assert.equal(await clone.exited, 0, 'Scoped Git clone failed');
    const command = async (...args: string[]) => {
        const child = Bun.spawn(['git', ...args], {
            cwd: join(root, 'repo'),
            env: gitEnv,
            stdout: 'pipe',
            stderr: 'pipe'
        });
        assert.equal(await child.exited, 0, 'Failed Git ' + args[0]);
        return (await new Response(child.stdout).text()).trim();
    };
    await command('switch', '-c', 'feat/chart');
    await command('push', '-u', 'origin', 'feat/chart');
    const named = (await request('branches')).find(
        (r: { name: string }) => r.name === 'feat/chart'
    );
    const prefix = 'branches/' + named.key + '/';
    const v = await request(prefix + 'tree');
    assert.equal(v.commit, await command('rev-parse', 'HEAD'));
    assert.deepEqual((await request(prefix + 'settings')).value.schedules, {});
    const draft = await request(prefix + 'files/extra.ts', 'PUT', {
        version: v.version,
        text: 'export const n=1;'
    });
    const saved = await request(prefix + 'commits', 'POST', {
        version: draft.version,
        message: 'Studio change'
    });
    await command('pull', '--ff-only');
    assert.equal(await command('rev-parse', 'HEAD'), saved.commit);
    assert.equal((await request('settings')).value.schedules.refresh, 60);
    const branch = randomUUID().replaceAll('-', '');
    const fork = repository(fixtures, null, String(project), branch);
    const original = await repo.head();
    const restored = await forkSource(repo, fork, { source: original.commit, pack: original.pack });
    assert.equal(restored.commit, original.commit);
    const forkPath = 'branches/' + branch + '/';
    const branchClone = Bun.spawn(
        ['git', 'clone', '--quiet', '--branch', 'stage-' + branch, projectGit, join(root, 'fork')],
        { env: gitEnv, stdout: 'ignore', stderr: 'pipe' }
    );
    assert.equal(await branchClone.exited, 0, 'Branch Git clone failed');
    const files = await request(forkPath + 'files/slides/Globe/screen.tsx', 'PUT', {
        version: restored.version,
        text: scaffold('slide', 'Globe').text
    });
    const committed = await request(forkPath + 'commits', 'POST', {
        version: files.version,
        message: 'Add branch slide'
    });
    assert.notEqual(committed.commit, original.commit);
    assert.equal((await repo.head()).commit, original.commit);
    assert.equal((await request(forkPath + 'backgrounds')).entries[0].name, 'Globe');
    console.log('Presentation branch clone, independent commit and slide discovery passed');
    await request('token', 'DELETE');
    const revoked = Bun.spawn(['git', 'ls-remote', projectGit], {
        env: gitEnv,
        stdout: 'ignore',
        stderr: 'ignore'
    });
    assert.notEqual(await revoked.exited, 0);
    console.log('Authenticated Git clone and revocation passed');
    const eligible = await executionAvailable();
    if (!eligible && process.env.TEST_WORKSPACE_RUNNER === '1')
        throw Error('Required Linux execution unavailable');
    if (!eligible) {
        assert.equal(
            (
                await fetch(base + 'builds', {
                    headers,
                    method: 'POST',
                    body: JSON.stringify({ version: tree.version })
                })
            ).status,
            503
        );
        console.log('Unavailable runner declined compilation');
    } else {
        const build = await request('builds', 'POST', { version: tree.version });
        const query = '?preview=' + build.hash + '&entry=element/Clock';
        assert.equal(
            (await request('call' + query, 'POST', { name: 'add', input: 40 })).result,
            42
        );

        assert.equal(build.schedules.refresh, 60);
        await request('releases', 'POST', {
            version: tree.version,
            stageCommit: String(commit),
            artifact: build.hash
        });
        await collections.projects.updateOne(
            { _id: project },
            { $set: { 'stages.0.publishedCommitId': commit } }
        );
        await collections.walls.insertOne({
            _version: 2,
            wallId: 'stage',
            boundSource: 'gallery',
            boundCommitId: String(commit),
            boundProjectId: String(project),
            boundSlideId: 'one'
        });
        for (let i = 0; i < 30; i++) {
            if ((await collections.runs.countDocuments({ state: { $exists: true } })) === 2) break;
            await Bun.sleep(400);
        }
        await request('call?wall=stage&entry=element/Clock&commit=' + commit, 'POST', {
            name: '#dispatch',
            input: 'demo'
        });
        for (let i = 0; i < 24; i++) {
            if (await collections.runs.countDocuments({ state: /demo/ })) break;
            await Bun.sleep(300);
        }
        const runs = await collections.runs.find().toArray();
        assert.ok(runs.some((r) => r.state?.includes('demo')));
        assert.equal(runs.find((r) => String(r._id).includes(':task:'))?.state, '42');
        assert.ok(
            JSON.parse(runs.find((r) => String(r._id).includes(':backend:'))?.state ?? '{}')
                .count >= 1
        );
        console.log(
            'HTTP authorization, migration, stale write, build, function, background task and gallery backend passed'
        );
    }
    if (process.env.CHROMIUM_PATH) {
        const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
        try {
            const ctx = await browser.newContext();
            const page = await ctx.newPage();
            await page.context().addCookies(cookies);
            page.on('pageerror', (e) => console.error(e.message.slice(0, 170)));
            await page.goto(origin + '/quarry/projects/' + project + '/source');
            await page.locator('button[data-node="elements/Clock.tsx"]').click({ timeout: 10000 });
            // The open file's editor by its name; review panes keep their own CodeMirror content.
            const sourceEditor = (p: typeof page) =>
                p.getByRole('textbox', { name: /^Code editor, / });
            await sourceEditor(page).waitFor({ timeout: 6000 });
            if (eligible) {
                await page.getByText('Preview ready', { exact: true }).waitFor();
                await page
                    .frameLocator('iframe[title="element/Clock"]')
                    .getByText('Clock')
                    .waitFor({ timeout: 10000 });
            }

            const codeUrl = page.url();
            // Task settings is a link that stays inside Studio: Run opens in the same tab (decision 83).
            const settings = page.getByRole('link', { name: 'Task settings', exact: true });
            assert.match((await settings.getAttribute('href')) ?? '', /\/run.*#settings$/);
            assert.equal(await settings.getAttribute('target'), null);
            await settings.click();
            await page.waitForURL('**/run**', { timeout: 10000 });
            const runtimeTab = page;
            await runtimeTab.getByRole('tab', { name: 'Feeds' }).click();
            const feed = runtimeTab.getByRole('switch', { name: 'Feed ticker' });
            await feed.waitFor();
            assert.ok(await feed.isEnabled());
            assert.ok(!(await feed.isChecked()));
            for (const enabled of [true, false]) {
                const [saved] = await Promise.all([
                    runtimeTab.waitForResponse(
                        (r) =>
                            decodeURIComponent(r.url()).includes('inputs') &&
                            r.request().method() === 'PUT'
                    ),
                    feed.click()
                ]);
                assert.ok(saved.ok());
                await runtimeTab
                    .getByRole('switch', { name: 'Feed ticker', checked: enabled, disabled: false })
                    .waitFor();
                assert.equal((await request('inputs')).inputs[0].enabled, enabled);
            }
            await setConfigValue({ key: 'workspace-inputs.catalog', updatedBy: email, value: [] });
            await runtimeTab.getByRole('tab', { name: /^Tasks/ }).click();
            await runtimeTab.getByRole('button', { name: 'Edit schedules' }).click();
            const interval = runtimeTab.getByRole('spinbutton', { name: /refresh/ });
            assert.equal(await interval.inputValue(), '60');
            await interval.fill('90');
            await runtimeTab.getByRole('button', { name: 'Save schedules' }).click();
            await interval.waitFor({ state: 'hidden', timeout: 5000 });
            assert.equal((await request('settings')).value.schedules.refresh, 90);
            const pinned = await legacyDatabase
                .collection('workspaceReleases')
                .findOne({ project: String(project) });
            if (eligible) assert.equal(pinned?.configVersion, 2);
            console.log('Schedule editor passed');
            await page.goto(codeUrl);
            await page.waitForURL(codeUrl);
            await page.locator('button[data-node="elements/Clock.tsx"]').click();
            const branchPage = await ctx.newPage();
            await branchPage.goto(page.url());
            const branches = branchPage.getByRole('button', { name: /^Branch: .*Switch branch$/ });
            const findBranch = branchPage.getByRole('textbox', { name: 'Find or name a branch' });
            // Typing a new name offers Create; Enter makes the branch and switches to it.
            await branches.click({ timeout: 10000 });
            await findBranch.fill('feat/studio');
            await findBranch.press('Enter');
            await branchPage.waitForURL('**/source?branch=*', { timeout: 10000 });
            await branches.click();
            await findBranch.fill('feat/chart');
            await findBranch.press('Enter');
            await branchPage.waitForURL('**/source?branch=' + named.key, { timeout: 10000 });
            await branchPage.close();
            console.log('Studio branch creation and switching passed');
            const peer = await page.context().newPage();
            await peer.goto(page.url());
            await peer.locator('button[data-node="elements/Clock.tsx"]').click({ timeout: 10000 });
            const remote = sourceEditor(peer);
            await remote.waitFor({ timeout: 6000 });
            const first = sourceEditor(page);
            await first.press('Control+End');
            await first.press('Enter');
            await first.pressSequentially('// client A');
            await remote.press('Control+Home');
            await remote.pressSequentially('/* client B */');
            await first
                .getByText('/* client B */', { exact: false })
                .first()
                .waitFor({ timeout: 9000 });
            await remote
                .getByText('// client A', { exact: false })
                .first()
                .waitFor({ timeout: 9000 });
            const source = await request('files/elements/Clock.tsx');
            assert.ok(source.text.includes('client A') && source.text.includes('client B'));
            console.log('Two CodeMirror edits converged');
        } finally {
            await browser.close();
        }
    }
} finally {
    web.kill();
    const deadline = setTimeout(() => web.kill('SIGKILL'), 10000);
    await web.exited;
    clearTimeout(deadline);
    await db.dropDatabase();
    await db.client.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
