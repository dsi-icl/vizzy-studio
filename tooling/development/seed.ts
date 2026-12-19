import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { MongoClient, ObjectId, type Db, type ClientSession } from 'mongodb';

import { parse } from '../../apps/agent/src/deployment';
import { assetKey, createObjectStore, type ObjectStore } from '../../apps/web/src/lib/assetStorage';
import { inputCatalog, bindingDigest, inputKey } from '../../apps/web/src/lib/workspaceInputs';
import { commitFiles, gitHttp } from '../../apps/web/src/server/workspace/git';
import { repository, type WorkspaceDB } from '../../apps/web/src/server/workspace/store';
import {
    developmentCollections,
    developmentWorkspace
} from '../../packages/db/src/collections/development.collection';
import { encryptValue } from '../../packages/db/src/configEnvelope';
import {
    createMainStage,
    createRenderingLayers,
    createMultiWallLayers,
    layerConfig,
    multiWallBackground,
    renderingBackground
} from '../fixtures.mjs';
import { examples, emails, walls, ports, uri } from './catalog';
import { seamMedia, type Sample } from './seamMedia';
import { seamRelease } from './seamPrograms';
import { seamSlides } from './seamSlides';

const id = (k: string) =>
    new ObjectId(
        createHash('sha256')
            .update('vizzy-dev/v1/' + k)
            .digest('hex')
            .slice(0, 24)
    );
const now = Date.now(),
    iso = new Date(now).toISOString();
const marker = { devSeed: 1 };
const [admin, owner, editor, viewer] = emails;
const media = ['wave.png', 'wave.webm'].map((name) => {
    const bytes = readFileSync('tooling/development/media/' + name);
    const url = 'dev-' + createHash('sha256').update(bytes).digest('hex') + name.slice(4);
    return { name, bytes, url, mimeType: name.endsWith('png') ? 'image/png' : 'video/webm' };
});
function slides(key: string) {
    const title = (text: string) => ({
        numericId: 12,
        type: 'text',
        config: layerConfig(960, 150, 1650, 145, 12),
        textHtml:
            '<p style="text-align:center;color:#e0fffa;font-size:2em"><strong>' +
            text +
            '</strong></p>',
        textRevision: 1
    });
    // Each slide's one background (decision 88), never a layer.
    const slide = (name: string, layers: unknown[], order = 0, program?: unknown) => ({
        id: 'dev-' + key + '-' + order,
        order,
        name,
        ...(program ? { program } : {}),
        layers
    });
    const background = renderingBackground;
    const grid = walls.find((w) => w.wallId === 'dev-' + key)?.layoutTemplate;
    if (grid) {
        const { columns, rows, screenWidth: w, screenHeight: h } = grid;
        const cells = [];
        for (let r = 0; r < rows; r++)
            for (let c = 0; c < columns; c++) {
                const x = (c + 0.5) * w,
                    y = (r + 0.5) * h,
                    n = (r * columns + c) * 2 + 1;
                cells.push(
                    {
                        numericId: n,
                        type: 'shape',
                        shape: 'rectangle',
                        config: layerConfig(x, y, w - 16, h - 16, n),
                        fill: (c + r) % 2 ? '#085766' : '#12244a',
                        strokeColor: '#61dcd6',
                        strokeDash: [],
                        strokeWidth: 6
                    },
                    {
                        ...title('Panel ' + (c + 1) + ' · ' + (r + 1)),
                        numericId: n + 1,
                        config: layerConfig(x, y, w - 80, 160, n + 1)
                    }
                );
            }
        return [
            slide('Panel coordinates', cells),
            slide(
                'Across the wall',
                [
                    {
                        ...title('Vizzy'),
                        config: layerConfig((w * columns) / 2, (h * rows) / 2, w - 80, 160, 1)
                    }
                ],
                1,
                background
            )
        ];
    }
    if (key === 'coordinates') return [slide('Screen coordinates', [])];
    if (key === 'empty') return [slide('Untitled', [])];
    if (key === 'grid')
        return [
            slide(
                'Seam alignment',
                createMultiWallLayers().filter((l) => !['web', 'image'].includes(l.type)),
                0,
                multiWallBackground
            )
        ];
    if (key === 'atlas')
        return ['London', 'Paris'].map((name, i) =>
            slide(
                name,
                [
                    {
                        type: 'map',
                        numericId: 1,
                        config: layerConfig(960, 540, 1920, 1080, 1),
                        style: 'protomaps-dark',
                        view: {
                            longitude: i ? 2.35 : -0.175,
                            latitude: i ? 48.86 : 51.5,
                            zoom: 12,
                            pitch: 0,
                            bearing: 0
                        }
                    },
                    title(name)
                ],
                i
            )
        );
    if (key === 'media')
        return media.map(({ name, url }, i) =>
            slide(
                i ? 'Motion' : 'Still',
                [
                    title(i ? 'Wave • video' : 'Wave • image'),
                    {
                        numericId: 2,
                        type: i ? 'video' : 'image',
                        config: layerConfig(960, 625, 1280, 720, 2),
                        name,
                        url: '/api/assets/' + url,
                        ...(i
                            ? {
                                  duration: 2,
                                  loop: true,
                                  rvfcActive: false,
                                  playback: {
                                      status: 'paused',
                                      anchorMediaTime: 0,
                                      anchorServerTime: 0
                                  }
                              }
                            : {})
                    }
                ],
                i,
                background
            )
        );
    if (key === 'welcome')
        return [
            slide(
                'Welcome',
                [
                    title('Welcome to Vizzy'),
                    ...createRenderingLayers()
                        .slice(0, 3)
                        .map((l) => ({
                            ...l,
                            config: { ...l.config, cx: l.config.cx * 1.5, cy: l.config.cy + 310 }
                        }))
                ],
                0,
                background
            ),
            slide('Next steps', [title('Open Studio to edit this slide')], 1, background)
        ];
    return [
        slide(
            'Source example',
            [
                title(
                    key === 'tasks' ? 'Background tasks • open Code' : 'Audience pulse • open Code'
                )
            ],
            0,
            background
        )
    ];
}
async function firstRun(db: Db, secret: string, session: ClientSession) {
    const records = developmentCollections(db);
    if (
        await records.config.findOne(
            { key: 'bootstrap.completedAt', value: { $type: 'string' } },
            { session }
        )
    )
        return false;
    if (
        (await records.user.findOne({}, { session })) ||
        (await records.config.findOne({ key: /^(smtp|bootstrap)\./ }, { session }))
    )
        throw Error(
            'Existing onboarding left untouched. Finish /bootstrap before running dev:seed.'
        );
    const settings: Record<string, unknown> = {
        'bootstrap.phase': 'completed',
        'bootstrap.firstAdminEmail': admin,
        'bootstrap.completedAt': iso,
        'bootstrap.smtpVerifiedAt': iso,
        'smtp.host': '127.0.0.1',
        'smtp.port': 31025,
        'smtp.from': 'vizzy@example.test',
        'smtp.user': 'local',
        'smtp.pass': 'local',
        'smtp.secure': false,
        'smtp.ignoreTLS': true,
        'smtp.requireTLS': false,
        'smtp.tlsRejectUnauthorized': true,
        'smtp.connectionTimeoutMs': 10000,
        'smtp.tlsServername': ''
    };
    await records.config.insertMany(
        Object.entries(settings).map(([key, value]) => ({
            key,
            version: 1,
            updatedAt: iso,
            updatedBy: 'dev:seed',
            ...(key === 'smtp.pass'
                ? { secret: encryptValue(value, secret), value: null, encrypted: true }
                : { value, encrypted: false })
        })),
        { session }
    );
    return true;
}
function workspace(db: Db, store: ObjectStore, project: string) {
    const collections: WorkspaceDB = developmentWorkspace(db);
    return repository(collections, store, project);
}
async function importGit(repo: ReturnType<typeof repository>, key: keyof typeof ports) {
    const [folder, branch] = ports[key];
    const git = (args: string[], input?: string) =>
        execFileSync('git', ['-C', '../' + folder, ...args], { input, maxBuffer: 12_000_000 });
    const tip = git(['rev-parse', '--verify', 'refs/heads/' + branch + '^{commit}'])
        .toString()
        .trim();
    const pack = git(['pack-objects', '--stdout', '--revs'], tip + '\n');
    const command = '0'.repeat(40) + ' ' + tip + ' refs/heads/main\0report-status\n';
    const body = Buffer.concat([
        Buffer.from((command.length + 4).toString(16).padStart(4, '0') + command + '0000'),
        pack
    ]);
    const response = await gitHttp(
        repo,
        await repo.head(),
        new Request('http://localhost/git-receive-pack', { method: 'POST', body }),
        'git-receive-pack'
    );
    if (!response.ok || (await repo.head()).commit !== tip)
        throw Error('Git import rejected: ' + (await response.text()).slice(0, 200));
}
export async function seed(
    client: MongoClient,
    db: Db,
    store: ObjectStore,
    secret: string,
    external?: keyof typeof ports
) {
    if (!/^vizzy_dev(?:_test_[a-f0-9]+)?$/.test(db.databaseName))
        throw Error('Local development database only');
    const records = developmentCollections(db);
    const counters = { users: 0, walls: 0, projects: 0, workspaces: 0 };
    await client.withSession((session) =>
        session.withTransaction(async () => {
            const fresh = await firstRun(db, secret, session);
            counters.users = 0;
            for (const email of emails) {
                const user = await records.user.findOne(
                    { $or: [{ email }, { _id: id(email) }] },
                    { session }
                );
                if (user || (email === admin && !fresh)) continue;
                await records.user.insertOne(
                    {
                        _id: id(email),
                        email,
                        emailVerified: true,
                        role:
                            email === admin
                                ? 'admin'
                                : email.startsWith('viewer@')
                                  ? 'viewer'
                                  : 'user',
                        name: 'Demo ' + email.split('@')[0],
                        createdAt: new Date(),
                        updatedAt: new Date(),
                        trustedPublisher: false,
                        ...marker
                    },
                    { session }
                );
                counters.users++;
            }
        })
    );
    for (const wall of walls) {
        if (
            await records.walls.findOne({
                $or: [{ wallId: wall.wallId }, { _id: id(wall.wallId) }]
            })
        )
            continue;
        await records.walls.insertOne({
            ...wall,
            _id: id(wall.wallId),
            ...marker,
            allowLivePreview: true,
            connectedNodes: 0,
            lastSeen: now,
            boundProjectId: null,
            boundCommitId: null,
            boundSlideId: null,
            boundSource: null,
            site: 'Development',
            createdAt: now,
            updatedAt: now,
            _version: 2
        });
        counters.walls++;
    }
    const author = await records.user.findOne({ email: owner });
    if (!author) throw Error('Example owner has been renamed. Refusing to assign new projects.');
    const catalog: readonly (readonly [string, string, string])[] = external
        ? [[external, ports[external][0], 'desktop']]
        : examples;
    for (const [key, name, layout] of catalog) {
        const projectId = id('project/' + key),
            head = id('draft/' + key),
            code = !!external || ['dashboard', 'tasks', 'coordinates'].includes(key);
        const published = code || key === 'empty' ? null : id('published/' + key);
        const existing = await records.projects.findOne({ _id: projectId });
        if (existing) continue;
        const wall = walls.find((w) => w.wallId === 'dev-' + layout)!;
        const repo = workspace(db, store, projectId.toHexString());
        const lab = key === 'seams' ? await seamMedia() : null;
        const samples: Sample[] = lab?.samples ?? (key === 'media' ? media : []);
        const sampleId = (name: string) => id(lab ? 'seams/' + name : name);
        const objects = lab?.objects ?? new Map<string, Buffer>();
        for (const f of samples) objects.set(assetKey(f.url), f.bytes);
        for (const [path, bytes] of objects) {
            const mimeType =
                samples.find((f) => assetKey(f.url) === path)?.mimeType ?? 'image/webp';
            if ((await store.size(path)) === null)
                await store.put(
                    path,
                    new Blob([new Uint8Array(bytes)], { type: mimeType }),
                    undefined,
                    true
                );
            if (!Buffer.from(await (await store.read(path)).arrayBuffer()).equals(bytes))
                throw Error('Media collision');
        }
        const release = lab ? await seamRelease(repo, published!.toHexString()) : null;
        if (release) counters.workspaces++;
        if (code) {
            if (!(await repo.head()).version) {
                if (external) await importGit(repo, external);
                else {
                    const coordinates = key === 'coordinates';
                    const root = coordinates
                        ? 'tooling/development/coordinates/'
                        : 'apps/web/tests/fixtures/pulse/';
                    const paths = coordinates
                        ? ['project/screen.tsx', 'package.json', 'vite.config.ts', '.gitignore']
                        : [
                              'project/screen.tsx',
                              'project/controller.tsx',
                              'server/index.ts',
                              'server/functions/Report.ts',
                              ...(key === 'tasks' ? ['tasks/Summary.ts'] : [])
                          ];
                    const files = await Promise.all(
                        paths.map((p) => repo.entry(p, readFileSync(root + p, 'utf8')))
                    );
                    await commitFiles(
                        repo,
                        { ...(await repo.head()), files, dirty: true },
                        'feat(example): Add ' + name
                    );
                }
                counters.workspaces++;
            }
        }
        await client.withSession((session) =>
            session.withTransaction(async () => {
                if (release) await records.workspaceReleases.insertOne(release, { session });
                const common = {
                    projectId,
                    stageId: 'main',
                    authorId: author._id,
                    content: {
                        slides: lab
                            ? seamSlides(samples, (name) => sampleId(name).toHexString(), now)
                            : slides(key)
                    },
                    isAutoSave: false,
                    createdAt: now,
                    _version: 3,
                    ...marker
                };
                if (published)
                    await records.commits.insertOne(
                        {
                            ...common,
                            _id: published,
                            parentId: null,
                            message: 'Published example',
                            isMutableHead: false
                        },
                        { session }
                    );
                await records.commits.insertOne(
                    {
                        ...common,
                        _id: head,
                        parentId: published,
                        message: 'Editable example',
                        isMutableHead: true
                    },
                    { session }
                );
                await records.projects.insertOne(
                    {
                        _id: projectId,
                        ...marker,
                        name,
                        authorOrganisation: 'Vizzy Development',
                        description:
                            key === 'coordinates'
                                ? 'Open project/screen.tsx in Code or preview on Laboratory to see the origin and size of each screen.'
                                : lab
                                  ? 'Run on Laboratory (2×2) to compare motion across both screen seams.'
                                  : code
                                    ? 'Open Code to inspect the example workspace.'
                                    : 'Local development example',
                        tags: ['development'],
                        visibility: published ? 'public' : 'private',
                        heroImages: [],
                        collaborators: [
                            { email: owner, role: 'owner' },
                            { email: editor, role: 'editor' },
                            { email: viewer, role: 'viewer' }
                        ],
                        defaultStageId: 'main',
                        stages: [createMainStage(head, published, wall.layoutTemplate)],
                        createdBy: owner,
                        createdAt: now,
                        updatedAt: now,
                        _version: 2
                    },
                    { session }
                );
                for (const { bytes, name, url, mimeType, ...metadata } of samples)
                    await records.assets.insertOne(
                        {
                            _id: sampleId(name),
                            ...metadata,
                            projectId,
                            name,
                            url,
                            mimeType,
                            folder: lab ? 'Calibration' : 'Waves',
                            size: bytes.length,
                            public: !lab,
                            createdAt: now,
                            updatedAt: now,
                            createdBy: owner,
                            _version: 1,
                            ...marker
                        },
                        { session }
                    );
            })
        );
        counters.projects++;
    }
    return counters;
}
// Only an explicit operator action may grant feeds on a seeded dev project.
export async function grantDevInputs(client: MongoClient, db: Db, project: ObjectId, raw: unknown) {
    const { projects, config } = developmentCollections(db);
    const inputs = inputCatalog.parse(raw);
    if (!inputs.length) throw Error('Supply at least one input');
    await client.withSession((session) =>
        session.withTransaction(async () => {
            const row = await projects.findOne({ _id: project, devSeed: 1 }, { session });
            if (!row) throw Error('Expected a seeded development project');
            const key = 'workspace-inputs.catalog';
            const existing = await config.findOne({ key }, { session });
            if (existing?.encrypted) throw Error('Cannot merge encrypted catalogue');
            const catalog = inputCatalog.parse(existing?.value ?? []);
            const stamp = {
                updatedAt: new Date().toISOString(),
                updatedBy: 'dev:import',
                encrypted: false
            };
            const count = catalog.length;
            for (const input of inputs) {
                const old = catalog.find((item) => item.name === input.name);
                const digest = bindingDigest(input);
                if (old && bindingDigest(old) !== digest)
                    throw Error('Conflicting input ' + input.name);
                if (!old) catalog.push(input);
                const grant = inputKey(project.toHexString(), input.name);
                const prior = await config.findOne({ key: grant }, { session });
                if (prior && prior.value !== digest)
                    throw Error('Existing grant changed or revoked. Use Tasks and feeds.');
                if (!prior)
                    await config.insertOne(
                        { ...stamp, key: grant, value: digest, version: 1 },
                        { session }
                    );
            }
            if (count !== catalog.length)
                await config.updateOne(
                    { key },
                    {
                        $set: { ...stamp, value: inputCatalog.parse(catalog) },
                        $inc: { version: 1 }
                    },
                    { session, upsert: true }
                );
        })
    );
}
export function local() {
    const env = parse(readFileSync('.vizzy-dev/bootstrap.env', 'utf8'));
    if (
        env.SERVER_DATABASE_URL !== uri ||
        env.VIZZY_S3_ENDPOINT !== 'http://127.0.0.1:38333' ||
        env.VIZZY_S3_BUCKET !== 'vizzy-dev' ||
        !env.SERVER_CONFIG_ENCRYPTION_KEY
    )
        throw Error('Expected the managed local development stack');
    return {
        client: new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }),
        store: createObjectStore(env)!,
        secret: env.SERVER_CONFIG_ENCRYPTION_KEY
    };
}
if (import.meta.main) {
    const key = process.argv[2] as keyof typeof ports | undefined;
    if (key !== undefined && !Object.hasOwn(ports, key))
        throw Error('Choose bitcoin, starter or microlod');
    const inputs =
        process.argv[3] === '--inputs' && key
            ? inputCatalog.parse(JSON.parse(readFileSync(0, 'utf8')))
            : null;
    const { client, store, secret } = local();
    try {
        console.log('Added', await seed(client, client.db(), store, secret, key));
        if (inputs) {
            const project = id('project/' + key);
            await grantDevInputs(client, client.db(), project, inputs);
            console.log(
                'Granted',
                inputs.map((i) => i.name),
                'to',
                project.toHexString()
            );
        }
    } finally {
        await client.close();
    }
}
