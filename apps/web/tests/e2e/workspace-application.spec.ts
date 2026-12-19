import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { MongoClient, ObjectId } from 'mongodb';
import sharp from 'sharp';

import {
    actorStorageState,
    installDeviceIdentity,
    readHarnessManifest,
    saveVersion
} from '../support/harness';
import { chromium, test, expect, type Browser, type Page } from '../support/test';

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
            await page.goto('/quarry/projects/' + project + '/source');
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
            const chooser = page.getByRole('dialog', { name: /^Publish / });
            const reviewing = page.getByRole('dialog', { name: /^Review and publish/ });
            // Only saved versions are published (decision 91): save the canvas as the newest
            // version. Its release review pins the code at the branch head.
            const saveCanvasVersion = async () => {
                await page.goto('/quarry/editor/' + project);
                await page.waitForURL('**/editor/*/*/**');
                await saveVersion(page);
                await expect(page.getByRole('dialog', { name: 'Save version' })).toBeHidden();
            };
            // Publish… lists the saved versions that are not live, newest first. A version with
            // programs opens the release review. The server-rendered button can precede
            // hydration, so retry only opening these read-only dialogs.
            const openReview = async () => {
                await page.goto('/quarry/projects/' + project + '/versions');
                await expect(async () => {
                    if (!(await reviewing.isVisible())) {
                        if (!(await chooser.isVisible()))
                            await page
                                .getByRole('region', { name: 'Releases' })
                                .getByRole('button', { name: 'Publish…', exact: true })
                                .first()
                                .click({ timeout: 1500 });
                        await chooser
                            .getByRole('radio', { name: /^Version \d+/ })
                            .first()
                            .check({ timeout: 1500 });
                        await chooser
                            .getByRole('button', { name: 'Review and publish…' })
                            .click({ timeout: 1500 });
                    }
                    await expect(reviewing).toBeVisible({ timeout: 1500 });
                }).toPass({ timeout: 12000 });
            };
            const tree = await (await page.request.get(base + 'tree')).json();
            expect(tree.commit).toBe(sha);
            const service = process.env.VIZZY_PORT_SERVICE;
            const counter = process.env.VIZZY_PORT_COUNTER ?? 'count';
            const runs = client.db().collection<{
                _id: string;
                state?: string;
                owner: string;
                workerNode?: string;
                sequence: number;
                source: string;
                generation: number;
                release: string;
            }>('workspaceRuns');
            const serviceRow = () => runs.findOne({ _id: project + ':service:' + service });
            const observed = (row: Awaited<ReturnType<typeof serviceRow>>) =>
                JSON.parse(row?.state ?? '{}').public?.[counter] ?? 0;
            if (service) {
                expect(service).toMatch(/^[A-Za-z][A-Za-z0-9_-]*$/);
                expect(restored || !!background).toBe(false);
                await page.reload();
                // Task settings opens Run in this tab (decision 83). Modes… sets how each
                // service runs from the next release; Feeds grants operator-approved inputs.
                await page.getByRole('link', { name: 'Task settings', exact: true }).click();
                await page.waitForURL('**/run**');
                await page.getByRole('button', { name: 'Modes…', exact: true }).click();
                const modes = page.getByRole('dialog', { name: 'Service modes' });
                const own = modes.getByRole('group', { name: service, exact: true });
                await own.getByRole('combobox', { name: 'Runs' }).click();
                await page.getByRole('option', { name: 'Always', exact: true }).click();
                await expect(own.getByRole('combobox', { name: 'Runs' })).toHaveText('Always');
                await own.getByRole('checkbox', { name: /^Warm standby/ }).check();
                await modes.getByRole('button', { name: 'Save', exact: true }).click();
                await expect(modes).toBeHidden();
                const saved = await (await page.request.get(base + 'settings')).json();
                expect(saved.value.services[service]).toMatchObject({
                    mode: 'always',
                    warm: true
                });
                const inputs = (process.env.VIZZY_PORT_INPUTS ?? '').split(',').filter(Boolean);
                if (inputs.length)
                    await page.getByRole('tab', { name: 'Feeds', exact: true }).click();
                for (const name of inputs) {
                    const feed = page.getByRole('switch', { name: 'Feed ' + name, exact: true });
                    if (!(await feed.isChecked())) await feed.click();
                    await expect(feed).toBeEnabled();
                    await expect(feed).toBeChecked();
                }
                expect(await serviceRow()).toBeNull();
            }
            if (!restored) {
                if (background) {
                    const library: Record<string, string> = {};
                    const files = Object.entries(background.files);
                    // Project data files are uploaded from the project's Media page.
                    await page.goto('/quarry/projects/' + project + '/media');
                    await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
                    const dialog = page.getByRole('dialog', { name: 'Upload media' });
                    await expect(
                        dialog.getByAltText('Code for uploading from a phone')
                    ).toBeVisible();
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
                await saveCanvasVersion();
                await openReview();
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
                await reviewing.getByRole('button', { name: 'Pin and publish' }).click();
                await expect(reviewing).toBeHidden({ timeout: 20000 });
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
            let offWall = 0;
            if (service) {
                await expect
                    .poll(async () => observed(await serviceRow()), { timeout: 30000 })
                    .toBeGreaterThan(0);
                const first = await serviceRow();
                expect(first).toMatchObject({ release, source: sha });
                await expect
                    .poll(async () => observed(await serviceRow()), { timeout: 20000 })
                    .toBeGreaterThan(observed(first));
                expect(await walls.countDocuments({ boundProjectId: project })).toBe(0);
                offWall = observed(await serviceRow());
                console.log('Off-wall observations', offWall, 'VFS', sha, 'release', release);
                const previewCounter = process.env.VIZZY_PORT_PREVIEW_COUNTER;
                if (previewCounter) {
                    // Opt in for apps that forward their service counter through the backend.
                    const latest = await (await page.request.get(base + 'tree')).json();
                    await post('draft-build', { version: latest.version });
                    await post('preview-runtime', { action: 'live' });
                    const status = async () =>
                        (await page.request.get(base + 'preview-runtime')).json();
                    const { generation } = await status();
                    try {
                        const previews = client.db().collection<{
                            _id: string;
                            outputs?: { wall: string; value: string }[];
                            checkpoint?: string;
                        }>('workspacePreviewSessions');
                        const counterValue = async () => {
                            const p = await previews.findOne({ _id: project });
                            const value = p?.outputs?.find((o) => o.wall === '@studio')?.value;
                            expect(
                                Object.keys(JSON.parse(p?.checkpoint ?? '{}').states ?? {}).some(
                                    (k) => k.startsWith('service:')
                                )
                            ).toBe(false);
                            return JSON.parse(value ?? '{}')[previewCounter] ?? 0;
                        };
                        await expect
                            .poll(counterValue, { timeout: 20000 })
                            .toBeGreaterThan(offWall);
                        const count = await counterValue();
                        await expect.poll(counterValue, { timeout: 20000 }).toBeGreaterThan(count);
                        expect((await status()).waitingFor).toEqual([]);
                        expect((await serviceRow())?.release).toBe(release);
                        console.log(
                            'Draft mirrored advancing published counter',
                            count,
                            await counterValue()
                        );
                    } finally {
                        await post('preview-runtime', { action: 'stop', generation });
                    }
                }
            }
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
            await gallery.getByRole('button', { name: 'Show on wall' }).click();
            await expect
                .poll(async () =>
                    (await walls.findOne({ wallId: wall }))?.boundCommitId?.toString()
                )
                .toBe(release);
            // Live requests use the active slide identity even when its implementation
            // falls back to the project controller. The review above selects Project directly.
            const controllerEntry = 'controller/' + (background?.name ?? 'Project');
            const embedded = gallery
                .frameLocator('iframe[title="Controller for Harness Workspace Release"]')
                .frameLocator('iframe[title="' + controllerEntry + '"]');
            await expect(embedded.locator('button').first()).toBeVisible({ timeout: 20000 });
            const initialConnections = authenticated;
            const marker = embedded.locator('body');
            await marker.evaluate((node) => node.setAttribute('data-mounted', 'yes'));
            await gallery.evaluate(() => window.dispatchEvent(new Event('test-renew')));
            await expect
                .poll(() => authenticated, { timeout: 15000 })
                .toBeGreaterThan(initialConnections);
            await expect(marker).toHaveAttribute('data-mounted', 'yes');
            let afterRenewal = authenticated;
            const portalAudit = (action: string) =>
                client
                    .db()
                    .collection('audits')
                    .countDocuments({
                        action,
                        projectId: new ObjectId(project),
                        actorId: 'portal:' + wall,
                        outcome: 'success',
                        // This fixture supplies a project controller. The audit records
                        // the resolved implementation, not the slide alias in the URL.
                        'executionContext.details.entry': 'controller/Project'
                    });
            await expect.poll(() => portalAudit('workspace.program')).toBeGreaterThan(0);
            const call = 'call?entry=' + controllerEntry + '&wall=' + wall + '&commit=' + release;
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
                let received = 0;
                if (screen && service)
                    p.on('websocket', (socket) =>
                        socket.on('framereceived', ({ payload }) => {
                            if (
                                typeof payload !== 'string' ||
                                !payload.includes('"workspace_public"')
                            )
                                return;
                            const frame = JSON.parse(payload);
                            if (
                                frame.type === 'workspace_public' &&
                                frame.commit === release &&
                                frame.project === project &&
                                frame.wall === wall &&
                                typeof frame.value?.[counter] === 'number'
                            )
                                received = frame.value[counter];
                        })
                    );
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
                    'iframe[title="' + (screen ? entry : controllerEntry) + '"]'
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
                return { p, frame, received: () => received };
            };
            const control = await devicePage('controller');
            await control.p.getByRole('button', { name: 'Expand app controls' }).click();
            await expect(
                control.p.getByRole('button', { name: 'Show slides', exact: true })
            ).toBeVisible();
            const screens: Awaited<ReturnType<typeof devicePage>>[] = [];
            for (let i = 0; i < tiles.length; i += 2)
                screens.push(
                    await devicePage(
                        'wall',
                        tiles[i],
                        tiles[i + 1],
                        Boolean((background || service) && i % 4)
                    )
                );
            expect(authenticated).toBe(afterRenewal);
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
            if (service) {
                expect((await state())[counter]).toBeGreaterThanOrEqual(offWall);
                const panels = () => Math.min(...screens.map((s) => s.received()));
                await expect.poll(panels, { timeout: 15000 }).toBeGreaterThanOrEqual(offWall);
                console.log(
                    'Late panel counts',
                    screens.map((s) => s.received())
                );
                const inputs = await runs
                    .find({ _id: { $regex: '^input:' + project + ':' } })
                    .toArray();
                console.log(
                    'Input owner nodes',
                    inputs.map((r) => r.workerNode)
                );

                for (const input of (process.env.VIZZY_PORT_INPUTS ?? '')
                    .split(',')
                    .filter(Boolean)) {
                    const matching = inputs.filter((r) => r._id.split(':')[2] === input);
                    expect(matching).toHaveLength(1);
                    expect(JSON.parse(matching[0].state ?? '{}').messages?.length).toBeGreaterThan(
                        0
                    );
                }
                const first = (await serviceRow())!;
                const signal = process.env.VIZZY_TEST_SUSPEND_REQUEST;
                if (signal) {
                    expect(first.workerNode).toMatch(/^test-2948[67]$/);
                    const start = Date.now();
                    await writeFile(signal, first.workerNode!, { flag: 'wx' });
                    await expect
                        .poll(
                            async () => {
                                const row = await serviceRow();
                                return (
                                    !!row &&
                                    row.generation > first.generation &&
                                    row.owner !== first.owner &&
                                    row.sequence > first.sequence
                                );
                            },
                            { timeout: 12000, intervals: [100] }
                        )
                        .toBe(true);
                    const successor = (await serviceRow())!;
                    expect(observed(successor)).toBeGreaterThanOrEqual(observed(first));
                    console.log(
                        'Ownership changed',
                        first.workerNode,
                        successor.workerNode,
                        Date.now() - start,
                        'ms',
                        observed(first),
                        observed(successor)
                    );
                    await expect
                        .poll(async () => observed(await serviceRow()), { timeout: 25000 })
                        .toBeGreaterThan(observed(successor));
                    await expect
                        .poll(async () => (await state())[counter], { timeout: 20000 })
                        .toBeGreaterThan(observed(first));
                    await expect.poll(state, { timeout: 10000 }).toMatchObject(expected);
                    await expect(screenCanvas).toBeVisible();
                    await expect
                        .poll(panels, { timeout: 20000 })
                        .toBeGreaterThan(observed(successor));
                    console.log(
                        'Recovered panel counts',
                        screens.map((s) => s.received())
                    );
                    expect((await serviceRow())?.owner).toEqual(successor.owner);
                    for (const before of inputs.filter((r) => r.workerNode === first.workerNode)) {
                        await expect
                            .poll(
                                async () => {
                                    const after = await runs.findOne({ _id: before._id });
                                    return (
                                        !!after &&
                                        after.owner !== before.owner &&
                                        after.generation > before.generation &&
                                        JSON.parse(after.state ?? '{}').updated >
                                            JSON.parse(before.state ?? '{}').updated
                                    );
                                },
                                { timeout: 20000 }
                            )
                            .toBe(true);
                        console.log('New provider sample after takeover', before._id.split(':')[2]);
                    }
                }
                // Identical files isolate source selection from schema changes.
                await git('checkout', '-B', 'main', sha);
                await git(
                    '-c',
                    'user.name=Fixture',
                    '-c',
                    'user.email=fixture@example.test',
                    'commit',
                    '--no-gpg-sign',
                    '--allow-empty',
                    '-m',
                    'test: Verify publication authority'
                );
                await git('push', 'origin', 'main');
                const second = await git('rev-parse', 'HEAD');
                expect((await serviceRow())?.source).toBe(sha);
                await saveCanvasVersion();
                await openReview();
                await reviewing
                    .getByRole('button', { name: 'Pin and publish' })
                    .click({ timeout: 25000 });
                await expect(reviewing).toBeHidden({ timeout: 20000 });
                await expect
                    .poll(async () => (await serviceRow())?.source, { timeout: 15000 })
                    .toBe(second);
                const moved = await serviceRow();
                expect(moved?.release).not.toBe(release);
                expect((await walls.findOne({ wallId: wall }))?.boundCommitId?.toString()).toBe(
                    release
                );
                await expect
                    .poll(async () => (await state())[counter], { timeout: 20000 })
                    .toBeGreaterThan(observed(moved));
                // Restoring publishes the earlier pinned version again: it is now the newest
                // version not live, and its review compares it with the live release.
                await openReview();
                await reviewing.getByRole('button', { name: 'Restore pinned release' }).click();
                await expect(reviewing).toBeHidden({ timeout: 20000 });
                await expect
                    .poll(async () => (await serviceRow())?.source, { timeout: 15000 })
                    .toBe(sha);
                expect((await serviceRow())?.release).toBe(release);
                expect((await (await page.request.get(base + 'tree')).json()).commit).toBe(second);
                const restoredCount = observed(await serviceRow());
                await expect
                    .poll(async () => (await state())[counter], { timeout: 20000 })
                    .toBeGreaterThan(restoredCount);
                expect(await state()).toMatchObject(expected);
                await expect.poll(panels, { timeout: 20000 }).toBeGreaterThan(restoredCount);
                await capture('-restored');
                console.log(
                    'Restored',
                    second,
                    'to',
                    sha,
                    'without rewinding Git or counter',
                    restoredCount
                );
            }
            // Suspension and publication changes can reconnect Gallery independently of
            // the panel we take offline below. Start a new observation after recovery.
            if (service || process.env.TEST_WORKSPACE_ELECTION === '1') {
                await expect(embedded.locator('button').first()).toBeVisible();
                afterRenewal = authenticated;
            }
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
            if (service) {
                await gallery.evaluate(
                    (id) =>
                        (
                            window as Window & {
                                __GALLERY_ENGINE__?: { unbindWall: (id: string) => void };
                            }
                        ).__GALLERY_ENGINE__?.unbindWall(id),
                    wall
                );
                await expect.poll(() => walls.countDocuments({ boundProjectId: project })).toBe(0);
                await expect
                    .poll(
                        () =>
                            runs.countDocuments({
                                _id: release + ':backend:' + wall,
                                $expr: { $gt: ['$until', '$$NOW'] }
                            }),
                        { timeout: 10000 }
                    )
                    .toBe(0);
                const released = observed(await serviceRow());
                await expect
                    .poll(async () => observed(await serviceRow()), { timeout: 25000 })
                    .toBeGreaterThan(released);
                console.log('Off-wall after unbind', released, observed(await serviceRow()));
            }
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
