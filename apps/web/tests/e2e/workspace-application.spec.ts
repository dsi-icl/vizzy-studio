import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { MongoClient, ObjectId } from 'mongodb';
import { chromium, test, expect, type Browser, type Page } from 'playwright/test';
import sharp from 'sharp';

import { actorStorageState, installDeviceIdentity, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
// Optional external contract, using a local checkout and a loopback-only disposable project.
const app = process.env.VIZZY_PORT_PATH;
const background = process.env.VIZZY_PORT_BACKGROUND
    ? (JSON.parse(process.env.VIZZY_PORT_BACKGROUND) as {
          name: string;
          cues: string[];
          files: Record<string, string>;
          ready?: string[];
      })
    : undefined;
const gpuOptions =
    process.platform === 'win32'
        ? { channel: 'msedge' }
        : {
              args: [
                  '--enable-unsafe-webgpu',
                  '--use-angle=swiftshader',
                  '--enable-features=Vulkan',
                  '--disable-vulkan-surface'
              ]
          };
if (background) test.use({ launchOptions: gpuOptions });
if (app)
    test('independent application can ship and receive a retried command', async ({
        page,
        browser
    }, info) => {
        test.setTimeout(background ? 300000 : 160000);
        const entry = background ? 'slide/' + background.name : 'application/Project';
        page.setDefaultTimeout(15000);
        const uri = new URL(process.env.SERVER_DATABASE_URL!);
        const gateway = new URL(process.env.TEST_SECOND_GATEWAY!);
        for (const url of [uri, gateway, new URL(readHarnessManifest().baseUrl)])
            expect(['localhost', '127.0.0.1']).toContain(url.hostname);
        expect(uri.pathname.startsWith('/vizzy_ui_disposable_')).toBe(true);
        const f = readHarnessManifest().fixtures.workspaceRelease!;
        const project = f.project;
        const base = '/api/projects/' + project + '/workspace/';
        const headers = { 'x-vizzy-workspace': '1' };
        const post = async (path: string, data: unknown) => {
            const send = () => page.request.post(base + path, { headers, data });
            let r = await send();
            // Membership can change between opening the dialog and the independent API review.
            // Only retry a read-only review blocked by the peer confirmation barrier.
            for (let attempt = 0; attempt < 4 && path === 'review' && !r.ok(); attempt++) {
                if (!(await r.text()).includes('Unable to confirm edits on every gateway. Retry.'))
                    break;
                await page.waitForTimeout(1000);
                r = await send();
            }
            expect(r.ok(), await r.text()).toBe(true);
            return r.json();
        };
        const { token } = await post('token', {});
        const root = await mkdtemp(join(tmpdir(), 'vizzy-release-'));
        const git = async (...args: string[]) =>
            (
                await promisify(execFile)('git', args, {
                    cwd: root,
                    env: {
                        ...process.env,
                        GIT_TERMINAL_PROMPT: '0',
                        GIT_CONFIG_COUNT: '2',
                        GIT_CONFIG_KEY_0: 'http.extraHeader',
                        GIT_CONFIG_VALUE_0:
                            'Authorization: Basic ' +
                            Buffer.from(
                                readHarnessManifest().actors.user_admin.email + ':' + token
                            ).toString('base64'),
                        GIT_CONFIG_KEY_1: 'credential.helper',
                        GIT_CONFIG_VALUE_1: ''
                    }
                })
            ).stdout.trim();

        const client = await MongoClient.connect(uri.href);
        const walls = client.db().collection('walls');
        const manifest = readHarnessManifest(),
            wall = manifest.fixtures.galleryWallId;
        const original = await walls.findOne({ wallId: wall });
        if (!original) throw Error('Missing wall');
        let gallery: Page | undefined;
        const clients: Browser[] = [];
        const [columns, rows, ...tiles] = (process.env.VIZZY_PORT_GRID ?? '16,4,0,0')
            .split(',')
            .map(Number);
        try {
            expect(original.boundProjectId).toBeNull();
            expect([columns, rows, ...tiles].every(Number.isSafeInteger)).toBe(true);
            expect(
                tiles.length > 0 &&
                    tiles.length % 2 === 0 &&
                    tiles.every((n, i) => n >= 0 && n < (i % 2 ? rows : columns))
            ).toBe(true);
            await client
                .db()
                .collection('projects')
                .updateOne(
                    { _id: new ObjectId(project) },
                    {
                        $set: {
                            visibility: 'public',
                            'stages.0.layout.columns': columns,
                            'stages.0.layout.rows': rows
                        }
                    }
                );
            await page.goto('/quarry/projects/' + project + '/code');
            await git('init', '-b', 'main');
            await git('fetch', '--no-tags', resolve(app), 'HEAD');
            const sha = await git('rev-parse', 'FETCH_HEAD');
            await git(
                'remote',
                'add',
                'origin',
                new URL('/api/projects/' + project + '/git', gateway).href
            );
            const restored = process.env.VIZZY_PORT_RESTORED === '1';
            if (!restored) await git('push', 'origin', 'FETCH_HEAD:refs/heads/main');
            const tree = await (await page.request.get(base + 'tree')).json();
            expect(tree.commit).toBe(sha);
            if (!restored) {
                if (background) {
                    const library: Record<string, string> = {};
                    const files = Object.entries(background.files);
                    await page.goto('/quarry/projects/' + project + '/assets');
                    await page
                        .getByRole('button', { name: 'Upload assets', exact: true })
                        .first()
                        .click();
                    const dialog = page.getByRole('dialog');
                    await expect(dialog.getByAltText('Upload QR Code')).toBeVisible();
                    const pick = page.waitForEvent('filechooser');
                    await dialog.getByRole('button', { name: /Upload data files/ }).click();
                    await (await pick).setFiles(files.map(([, file]) => file));
                    for (const [path, file] of files) {
                        const lookup = { projectId: new ObjectId(project), name: basename(file) };
                        const uploaded = () => client.db().collection('assets').findOne(lookup);
                        await expect
                            .poll(async () => (await uploaded())?.mediaIndex?.version, {
                                timeout: 60000
                            })
                            .toMatch(/^[0-9a-f]{64}$/);
                        const row = await uploaded();
                        expect(row?.mimeType).toBe('application/octet-stream');
                        library[path] = String(row?._id);
                    }
                    const settings = await page.request.put(base + 'settings', {
                        headers,
                        data: { version: 0, value: { sdk: 1, schedules: {}, library } }
                    });
                    expect(settings.ok(), await settings.text()).toBe(true);
                    const slides = background.cues.map((cue, order) => ({
                        id: order === 0 ? f.slide : 'stop-' + order,
                        name: cue,
                        order,
                        program: { kind: 'slide', name: background.name, cue },
                        layers: []
                    }));
                    await client
                        .db()
                        .collection('commits')
                        .updateOne(
                            { _id: new ObjectId(f.commit), projectId: new ObjectId(project) },
                            { $set: { 'content.slides': slides } }
                        );
                }
                const pendingPeers = 'Unable to confirm edits on every gateway. Retry.';
                await page.goto('/quarry/projects/' + project + '/commits');
                // The server-rendered button can be visible before hydration finishes.
                await expect(async () => {
                    if (!(await page.getByRole('dialog').isVisible()))
                        await page
                            .getByRole('button', { name: /Review code|Review and publish/ })
                            .first()
                            .click();
                    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 2000 });
                }).toPass({ timeout: 12000 });
                const preview = page
                    .frameLocator('iframe[title="' + entry + '"]')
                    .locator('canvas');
                const unavailable = page.getByRole('alert').filter({ hasText: pendingPeers });
                // A gateway can join between the push and the first review. Retry only the read-only review.
                await expect
                    .poll(
                        async () => {
                            if (await unavailable.isVisible())
                                await page.getByRole('button', { name: 'Refresh review' }).click();
                            return preview.isVisible();
                        },
                        { timeout: 35000, intervals: [500, 1500, 2500] }
                    )
                    .toBe(true);
                const plan = await post('review', { version: tree.version, stageCommit: f.commit });
                expect(plan.source).toBe(sha);
                await expect(
                    page
                        .frameLocator('iframe[title="controller/Project"]')
                        .getByRole('button')
                        .first()
                ).toBeVisible();
                await page
                    .getByLabel('Review screen')
                    .selectOption(String(tiles[1] * columns + tiles[0]));
                await expect(
                    page.frameLocator('iframe[title="' + entry + '"]').locator('canvas')
                ).toBeVisible();
                await page.getByRole('button', { name: 'Pin and publish' }).click();
                await expect(page.getByRole('dialog')).toBeHidden({ timeout: 20000 });
            }
            const release = restored
                ? String(
                      (
                          await client
                              .db()
                              .collection('projects')
                              .findOne({ _id: new ObjectId(project) })
                      )?.stages[0].publishedCommitId ?? ''
                  )
                : (await post('review', { version: tree.version, stageCommit: f.commit }))
                      .published;
            expect(release).toBeTruthy();
            await walls.updateOne(
                { _id: original._id },
                { $set: { 'layoutTemplate.columns': columns, 'layoutTemplate.rows': rows } }
            );
            gallery = await browser.newPage({
                baseURL: manifest.baseUrl,
                storageState: { cookies: [], origins: [] }
            });
            await installDeviceIdentity(gallery.context(), {
                kind: 'gallery',
                device: manifest.devices.dev_gallery_active,
                wallId: wall
            });
            // Trigger only the long Gallery renewal timer. Keep runner, sockets and device clocks real.
            await gallery.addInitScript(() => {
                if (window !== window.top) return;
                const schedule = window.setTimeout.bind(window);
                window.setTimeout = ((
                    callback: TimerHandler,
                    delay?: number,
                    ...args: unknown[]
                ) => {
                    if (
                        typeof callback === 'function' &&
                        delay &&
                        delay > 11 * 3600000 &&
                        delay < 12 * 3600000
                    ) {
                        window.addEventListener('test-renew', () => callback(...args), {
                            once: true
                        });
                        return 0;
                    }
                    return schedule(callback, delay, ...args);
                }) as typeof window.setTimeout;
            });
            let authenticated = 0;
            gallery.on('websocket', (socket) =>
                socket.on('framereceived', ({ payload }) => {
                    if (typeof payload === 'string' && payload.includes('"hello_authenticated"'))
                        authenticated++;
                })
            );
            await gallery.goto('/gallery?w=' + wall + '&c=0&r=0&enroll');
            await gallery
                .locator('button[aria-haspopup="dialog"]')
                .filter({ hasText: 'Harness Workspace Release' })
                .click({ timeout: 12000 });
            await gallery.getByRole('button', { name: 'Load project' }).click();
            await expect
                .poll(async () =>
                    (await walls.findOne({ wallId: wall }))?.boundCommitId?.toString()
                )
                .toBe(release);
            const embedded = gallery
                .frameLocator('iframe[title="Controller for Harness Workspace Release"]')
                .frameLocator('iframe[title="controller/Project"]');
            await expect(embedded.locator('button').first()).toBeVisible({ timeout: 20000 });
            const initialConnections = authenticated;
            const marker = embedded.locator('body');
            await marker.evaluate((node) => node.setAttribute('data-mounted', 'yes'));
            await gallery.evaluate(() => window.dispatchEvent(new Event('test-renew')));
            await expect
                .poll(() => authenticated, { timeout: 15000 })
                .toBeGreaterThan(initialConnections);
            await expect(marker).toHaveAttribute('data-mounted', 'yes');
            const afterRenewal = authenticated;
            const portalAudit = (action: string) =>
                client
                    .db()
                    .collection('audits')
                    .countDocuments({
                        action,
                        projectId: new ObjectId(project),
                        actorId: 'portal:' + wall,
                        outcome: 'success',
                        'executionContext.details.entry': 'controller/Project'
                    });
            await expect.poll(() => portalAudit('workspace.program')).toBeGreaterThan(0);
            const call = 'call?entry=controller/Project&wall=' + wall + '&commit=' + release;
            const state = async () => (await post(call, { name: '#public' })).result;
            await expect.poll(state, { timeout: 15000 }).toBeTruthy();
            async function checkElection(expected: Record<string, unknown>) {
                const admin = client.db('admin');
                const status = await admin.command({ replSetGetStatus: 1 });
                expect(status.set).toBe('vizzyCompare');
                expect(status.members.map((m: { name: string }) => m.name).sort()).toEqual([
                    '127.0.0.1:29479',
                    '127.0.0.1:29480',
                    '127.0.0.1:29481'
                ]);
                const primary = async () => (await admin.command({ hello: 1 })).primary;
                const before = await primary(),
                    start = Date.now();
                await admin
                    .command({ replSetStepDown: 20, secondaryCatchUpPeriodSecs: 5 })
                    .catch(() => {});
                await expect
                    .poll(
                        async () => {
                            const current = await primary().catch(() => null);
                            return Boolean(current && current !== before);
                        },
                        { timeout: 30000 }
                    )
                    .toBe(true);
                await expect
                    .poll(async () => state().catch(() => null), { timeout: 25000 })
                    .toMatchObject(expected);
                console.log('State readable after election in', Date.now() - start, 'ms');
            }
            const devicePage = async (
                kind: 'wall' | 'controller',
                c = 0,
                r = 0,
                second = false
            ) => {
                const screen = kind === 'wall';
                // Each physical panel has a separate GPU process. Avoid sharing a software adapter.
                const deviceBrowser =
                    screen && background ? await chromium.launch(gpuOptions) : browser;
                if (deviceBrowser !== browser) clients.push(deviceBrowser);
                const p = await deviceBrowser.newPage({
                    baseURL: second ? gateway.href : manifest.baseUrl,
                    storageState: { cookies: [], origins: [] },
                    viewport: screen ? { width: 1920, height: 1080 } : { width: 420, height: 850 }
                });
                await installDeviceIdentity(p.context(), {
                    kind,
                    col: c,
                    row: r,
                    wallId: wall,
                    device: screen
                        ? manifest.devices.dev_wall_gallery
                        : manifest.devices.dev_controller_active
                });
                await p.goto('/' + kind + '?w=' + wall + '&c=' + c + '&r=' + r);
                const frame = p.frameLocator(
                    'iframe[title="' + (screen ? entry : 'controller/Project') + '"]'
                );
                await expect(frame.locator(screen ? 'canvas' : 'button').first()).toBeVisible({
                    timeout: 15000
                });
                if (screen && background) {
                    const bounds = await frame
                        .locator('canvas')
                        .first()
                        .evaluate((canvas) => {
                            const { width, height } = canvas.getBoundingClientRect();
                            return [window.innerWidth, window.innerHeight, width, height];
                        });
                    expect(bounds).toEqual([1920, 1080, 1920, 1080]);
                }
                return { p, frame };
            };
            const control = await devicePage('controller');
            await control.p.getByRole('button', { name: 'Expand app controls' }).click();
            await expect(
                control.p.getByRole('button', { name: 'Show slides', exact: true })
            ).toBeVisible();
            const screens: Awaited<ReturnType<typeof devicePage>>[] = [];
            for (let i = 0; i < tiles.length; i += 2)
                screens.push(
                    await devicePage('wall', tiles[i], tiles[i + 1], Boolean(background && i % 4))
                );
            if (background) {
                const slides = background.cues;
                const firstScreen = screens[0].frame;
                await firstScreen
                    .locator('canvas')
                    .evaluate((el) => el.setAttribute('data-persistent', 'yes'));
                for (const [i, cue] of slides.entries()) {
                    if (i)
                        await control.p.evaluate(
                            ({ project, release, slide }) => {
                                (
                                    window as unknown as {
                                        __CONTROLLER_ENGINE__: {
                                            bindSlide: (
                                                project: string,
                                                release: string,
                                                slide: string
                                            ) => void;
                                        };
                                    }
                                ).__CONTROLLER_ENGINE__.bindSlide(project, release, slide);
                            },
                            { project, release, slide: 'stop-' + i }
                        );
                    for (const { frame } of screens)
                        await expect(frame.locator(background.ready?.[i] ?? 'canvas')).toBeVisible({
                            timeout: 45000
                        });
                    await expect(firstScreen.locator('canvas')).toHaveAttribute(
                        'data-persistent',
                        'yes'
                    );
                    console.log('Rendered', cue);
                    if (i === 0 || i === slides.length - 1) {
                        for (const [tile, { p }] of screens.entries()) {
                            await expect
                                .poll(
                                    async () => {
                                        const image = await p.screenshot({
                                            path: info.outputPath(
                                                'stop-' + i + '-panel-' + tile + '.png'
                                            )
                                        });
                                        const stats = await sharp(image).stats();
                                        return stats.channels.some((channel) => channel.stdev > 2);
                                    },
                                    {
                                        timeout: 30000,
                                        message: 'Expected visible detail on panel ' + tile
                                    }
                                )
                                .toBe(true);
                        }
                    }
                    if (i === 0 && process.env.TEST_WORKSPACE_ELECTION === '1')
                        await checkElection(await state());
                }
                for (const { p } of [...screens, control]) await p.close();
                console.log(restored ? 'Restored' : 'Published', sha, 'as', release);
                return;
            }
            const capture = async (suffix: string) => {
                await control.p.screenshot({
                    path: info.outputPath('control' + suffix + '.jpg'),
                    quality: 88
                });
                for (const [i, { p }] of screens.entries())
                    await p.screenshot({
                        path: info.outputPath('tile' + i + suffix + '.jpg'),
                        quality: 88
                    });
            };
            await expect
                .poll(() =>
                    screens[0].frame
                        .locator('canvas')
                        .evaluate((el) => (el as HTMLCanvasElement).toDataURL().length)
                )
                .toBeGreaterThan(20000);
            await capture('');
            const screenCanvas = screens[0].frame.locator('canvas');
            const signature = () =>
                screenCanvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
            const beforeInput = await signature();
            const input = JSON.parse(process.env.VIZZY_PORT_COMMAND!);
            const expected = JSON.parse(process.env.VIZZY_PORT_EXPECT!);
            expect(await state()).not.toMatchObject(expected);
            const command = { name: '#dispatchOnce', input: { key: 'retry', value: input } };
            await post(call, command);
            await post(call, command);
            await expect.poll(state, { timeout: 15000 }).toMatchObject(expected);
            if (process.env.TEST_WORKSPACE_ELECTION === '1') await checkElection(expected);
            const conflict = await page.request.post(base + call, {
                headers,
                data: { ...command, input: { key: 'retry', value: null } }
            });
            expect(conflict.status()).toBe(409);
            await post(call, command);
            expect(
                (
                    await client
                        .db()
                        .collection<{ _id: string; receipts: unknown[] }>('workspaceRuns')
                        .findOne({ _id: release + ':backend:' + wall })
                )?.receipts
            ).toHaveLength(1);
            const button = process.env.VIZZY_PORT_BUTTON;
            if (button) {
                await expect
                    .poll(async () => (await signature()) !== beforeInput, { timeout: 15000 })
                    .toBe(true);
                const initial = await signature();
                await screens[0].p.context().setOffline(true);
                await control.frame
                    .getByRole('button', { name: new RegExp('^' + button + '$', 'i') })
                    .click();
                await expect.poll(state, { timeout: 15000 }).not.toMatchObject(expected);
                await screens[0].p.context().setOffline(false);
                await expect
                    .poll(async () => (await signature()) !== initial, { timeout: 15000 })
                    .toBe(true);
                await control.p.waitForTimeout(2200);
                await capture('-changed');
                // Joins and reconnects repeat the current binding. A real slide
                // navigation advances it and must obtain a new scoped grant.
                expect(authenticated).toBe(afterRenewal);
                const beforeNavigation = await walls.findOne({ wallId: wall });
                await control.p.evaluate(
                    ({ project, release, slide }) =>
                        (
                            window as unknown as {
                                __CONTROLLER_ENGINE__: {
                                    bindSlide(project: string, commit: string, slide: string): void;
                                };
                            }
                        ).__CONTROLLER_ENGINE__.bindSlide(project, release, slide),
                    { project, release, slide: f.slide }
                );
                await expect
                    .poll(async () => (await walls.findOne({ wallId: wall }))?.bindingRevision)
                    .toBeGreaterThan(beforeNavigation!.bindingRevision);
                await expect
                    .poll(() => authenticated, { timeout: 15000 })
                    .toBeGreaterThan(afterRenewal);
                await expect(embedded.locator('button').first()).toBeVisible({ timeout: 15000 });
                const prior = await portalAudit('workspace.dispatch');
                await embedded
                    .getByRole('button', { name: new RegExp('^' + button + '$', 'i') })
                    .click({ timeout: 12000 });
                await expect.poll(() => portalAudit('workspace.dispatch')).toBeGreaterThan(prior);
                console.log('Gallery controller loaded and dispatched through the Portal grant');
            }
            for (const { p } of [...screens, control]) await p.close();
            console.log('Published', sha, 'and verified controller delivery');
        } finally {
            try {
                if (
                    gallery &&
                    (await walls.findOne({ _id: original._id }))?.boundProjectId?.toString() ===
                        project
                ) {
                    await gallery.evaluate(
                        (id) =>
                            (
                                window as Window & {
                                    __GALLERY_ENGINE__?: { unbindWall: (id: string) => void };
                                }
                            ).__GALLERY_ENGINE__?.unbindWall(id),
                        wall
                    );
                    await expect
                        .poll(
                            async () =>
                                (await walls.findOne({ _id: original._id }))?.boundProjectId ?? null
                        )
                        .toBeNull();
                }
            } finally {
                await Promise.allSettled(clients.map((client) => client.close()));
                await walls.updateOne(
                    { _id: original._id },
                    { $set: { layoutTemplate: original.layoutTemplate } }
                );
                await client.close();
                await rm(root, { recursive: true, force: true });
            }
        }
    });
