import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

import {
    editorLimit,
    checkPath,
    conflict,
    validateTree,
    WorkspaceError,
    type Head,
    type InitialCommit,
    type Repository
} from './store';

const branchName = (repo: Repository, base: Head) =>
    base.refName ?? (repo.branch ? 'stage-' + repo.branch : 'main');
const ref = (repo: Repository, base: Head) => 'refs/heads/' + branchName(repo, base);
type Git = (args: string[], input?: string | Uint8Array) => Promise<Buffer>;
let active = 0;
async function withRepo<T>(repo: Repository, base: Head, work: (git: Git) => Promise<T>) {
    if (active >= 6) throw new WorkspaceError('Git is busy', 503);
    active++;
    let dir: string | undefined;
    try {
        dir = await mkdtemp(join(tmpdir(), 'vizzy-git-'));
        const git: Git = (args, input = '') =>
            new Promise((resolve, reject) => {
                const child = spawn(
                    'git',
                    [
                        '-c',
                        'receive.fsckObjects=true',
                        '-c',
                        'receive.maxInputSize=10000000',
                        '-c',
                        'gc.auto=0',
                        '-c',
                        'receive.autogc=false',
                        '-c',
                        'pack.threads=1',
                        ...args
                    ],
                    {
                        cwd: dir,
                        windowsHide: true,
                        timeout: 30000,
                        env: {
                            PATH: process.env.PATH,
                            SystemRoot: process.env.SystemRoot,
                            HOME: dir,
                            GIT_CONFIG_NOSYSTEM: '1',
                            GIT_TERMINAL_PROMPT: '0',
                            GIT_AUTHOR_NAME: 'Vizzy',
                            GIT_COMMITTER_NAME: 'Vizzy',
                            GIT_AUTHOR_EMAIL: 'studio@vizzy.invalid',
                            GIT_COMMITTER_EMAIL: 'studio@vizzy.invalid'
                        }
                    }
                );
                const out: Buffer[] = [];
                let bytes = 0;
                child.on('error', reject);
                child.stderr.resume();
                child.stdin.on('error', () => {});
                child.stdout.on('data', (chunk: Buffer) => {
                    bytes += chunk.length;
                    if (bytes > 12000000) child.kill();
                    else out.push(chunk);
                });
                child.on('close', (code) =>
                    code === 0 && bytes <= 12000000
                        ? resolve(Buffer.concat(out))
                        : reject(
                              new WorkspaceError(
                                  'Git operation failed or exceeded limit: ' + args[0],
                                  422
                              )
                          )
                );
                child.stdin.end(input);
            });
        await git([
            'init',
            '--quiet',
            '--bare',
            '--initial-branch=' + branchName(repo, base),
            '--object-format=sha1'
        ]);
        if (base.commit) {
            await git(['index-pack', '--stdin'], await repo.read(base.pack));
            await git(['update-ref', ref(repo, base), base.commit]);
        }
        return await work(git);
    } finally {
        active--;
        if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
}

async function advance(
    repo: Repository,
    base: Head,
    git: Git,
    commit: string,
    files: Head['files'],
    initialize?: InitialCommit,
    lastPush?: Head['lastPush']
) {
    const previous = new Map(base.files.map((file) => [file.path, file]));
    const moves: NonNullable<Head['moves']> = [];
    if (lastPush && base.commit) {
        // Valid workspace paths exclude tabs, newlines and Git quoting characters.
        const changes = await git([
            'diff-tree',
            '--no-commit-id',
            '-r',
            '--name-status',
            '--diff-filter=R',
            '-M60%',
            '-l200',
            base.commit,
            commit
        ]);
        for (const line of changes.toString().trimEnd().split('\n')) {
            const [kind, from, to] = line.split('\t');
            if (kind.startsWith('R') && previous.has(from) && files.some((f) => f.path === to))
                moves.push({ from, to });
        }
    }
    const pack = await repo.put(await git(['pack-objects', '--stdout', '--revs'], commit + '\n'));
    return repo.save(
        base,
        {
            commit,
            ...(lastPush ? { lastPush, moves } : {}),
            pack,
            dirty: false,
            files: files.map(({ path, hash, size, identity }) => ({
                path,
                hash,
                size,
                revision:
                    previous.get(path)?.hash === hash
                        ? previous.get(path)?.revision
                        : crypto.randomUUID(),
                ...(identity ? { identity } : {})
            }))
        },
        initialize
    );
}
export function commitFiles(
    repo: Repository,
    base: Head,
    message: string,
    initialize?: InitialCommit
) {
    if (!base.dirty || !message.trim() || message.length > 500)
        throw new WorkspaceError('Provide changes and a commit message');
    return withRepo(repo, base, async (git) => {
        const index = [];
        for (const f of base.files) {
            const oid = (await git(['hash-object', '-w', '--stdin'], await repo.read(f.hash)))
                .toString()
                .trim();
            index.push('100644 ' + oid + '\t' + checkPath(f.path) + '\0');
        }
        await git(['update-index', '-z', '--index-info'], index.join(''));
        const tree = (await git(['write-tree'])).toString().trim();
        const commit = (
            await git(
                ['commit-tree', tree, ...(base.commit ? ['-p', base.commit] : [])],
                message + '\n'
            )
        )
            .toString()
            .trim();
        return advance(repo, base, git, commit, base.files, initialize);
    });
}
export function history(repo: Repository, base: Head) {
    if (!base.commit) return Promise.resolve([]);
    return withRepo(repo, base, async (git) =>
        (await git(['log', '-50', '--format=%H %s', ref(repo, base)])).toString().trim().split('\n')
    );
}
async function treeBlobs(git: Git, commit: string) {
    const lines = (await git(['ls-tree', '-rz', '-l', commit]))
        .toString()
        .split('\0')
        .filter(Boolean);
    const blobs = lines.map((line) => {
        const m = /^100644 blob ([a-f0-9]{40}) +(\d+)\t(.+)$/.exec(line);
        if (!m) throw new WorkspaceError('Only ordinary source files are supported');
        return { path: checkPath(m[3]), hash: m[1], size: Number(m[2]) };
    });
    if (blobs.some((b) => b.path.toLowerCase() === 'vizzy.json'))
        throw new WorkspaceError('Remove vizzy.json and configure schedules in Studio', 422);
    validateTree(blobs);
    return blobs;
}
export async function pinnedFiles(
    repo: Repository,
    pin: { source: string; pack?: string },
    path: string | null
) {
    if (!pin.pack || !/^[a-f0-9]{40}$/.test(pin.source))
        throw new WorkspaceError('This release has no archived Git pack', 404);
    return withRepo(
        repo,
        { ...(await repo.head()), commit: pin.source, pack: pin.pack },
        async (git) => {
            const blobs = await treeBlobs(git, pin.source);
            const file = blobs.find((f) => f.path === path);
            if (path !== null && !file) throw new WorkspaceError('Missing source file', 404);
            if (file && file.size > editorLimit)
                throw new WorkspaceError('File exceeds the preview limit', 413);
            return {
                source: pin.source,
                files: blobs.map((f) => ({
                    path: f.path,
                    size: f.size,
                    preview: f.size <= editorLimit
                })),
                text: file ? (await git(['cat-file', 'blob', file.hash])).toString() : null
            };
        }
    );
}
async function importTree(repo: Repository, git: Git, commit: string) {
    const blobs = await treeBlobs(git, commit);
    const files = [];
    for (const blob of blobs) {
        const data = await git(['cat-file', 'blob', blob.hash]);
        if (!Buffer.from(data.toString()).equals(data)) throw new WorkspaceError('Expected UTF-8');
        files.push(await repo.entry(blob.path, data.toString()));
    }
    return files;
}
export async function limitedBody(request: Request, max = 1500000) {
    if (Number(request.headers.get('content-length')) > max)
        throw new WorkspaceError('Request too large', 413);
    const reader = request.body?.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    if (reader)
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if ((size += value.length) > max) {
                await reader.cancel();
                throw new WorkspaceError('Request too large', 413);
            }
            parts.push(value);
        }
    return Buffer.concat(parts);
}
const zero = '0'.repeat(40);
export function validateBranch(name: string) {
    if (
        name.length > 128 ||
        /^(?:main|head|stage-[a-f0-9]{32})(?:\/|$)/i.test(name) ||
        name
            .split('/')
            .some(
                (p) =>
                    !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(p) ||
                    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) ||
                    p.includes('..') ||
                    p.endsWith('.') ||
                    p.toLowerCase().endsWith('.lock')
            )
    )
        throw new WorkspaceError(
            'Use a new branch name such as feat/chart. Main and stage refs are reserved.',
            409
        );
}
/**
 * Every project has a Git repository, code or not (decision 3). A project without code gets an
 * empty first commit on main when its first branch is made, so the branch is paired in Git too.
 */
function startRepository(repo: Repository, base: Head) {
    return withRepo(repo, base, async (git) => {
        const tree = (await git(['mktree'])).toString().trim();
        const commit = (await git(['commit-tree', tree], 'Start the project repository\n'))
            .toString()
            .trim();
        return advance(repo, base, git, commit, []);
    });
}
export async function createSourceBranch(repo: Repository, base: Head, name: string) {
    validateBranch(name);
    if (base.dirty)
        throw new WorkspaceError('Save main’s code as a version before branching.', 409);
    const from = base.commit ? base : await startRepository(repo, base);
    return repo.createNamed(name, { files: from.files, commit: from.commit, pack: from.pack });
}
function packet(s: string) {
    return (Buffer.byteLength(s) + 4).toString(16).padStart(4, '0') + s;
}
function result(service: string, advertise: boolean, body: Buffer) {
    const prefix = advertise ? packet('# service=' + service + '\n') + '0000' : '';
    return new Response(new Uint8Array(Buffer.concat([Buffer.from(prefix), body])), {
        headers: {
            'cache-control': 'no-store',
            'content-type': 'application/x-' + service + (advertise ? '-advertisement' : '-result')
        }
    });
}
function commands(input: Buffer) {
    let offset = 0;
    const refs = [];
    let capabilities: string[] = [];
    while (true) {
        const header = input.subarray(offset, offset + 4).toString();
        if (header === '0000') break;
        const length = parseInt(header, 16);
        if (
            !/^[0-9a-f]{4}$/i.test(header) ||
            length < 5 ||
            offset + length > input.length ||
            refs.length >= 128
        )
            throw new WorkspaceError('Invalid push');
        const [line, caps] = input
            .subarray(offset + 4, offset + length)
            .toString()
            .split('\0');
        const m = /^([a-f0-9]{40}) ([a-f0-9]{40}) (refs\/[^\s\x00-\x1f]+)$/.exec(line.trimEnd());
        if (!m) throw new WorkspaceError('Invalid ref command');
        if (!offset) capabilities = caps?.trim().split(' ') ?? [];
        refs.push({ old: m[1], next: m[2], ref: m[3] });
        offset += length;
    }
    if (!refs.length) throw new WorkspaceError('Missing Git ref');
    return { refs, capabilities };
}
export function gitHttp(
    repo: Repository,
    base: Head,
    request: Request,
    path: string,
    push?: { by: string; changed: (head: Head) => void }
) {
    const advertise = request.method === 'GET' && path === 'info/refs';
    const service = advertise ? new URL(request.url).searchParams.get('service') : path;
    if (
        (!advertise && request.method !== 'POST') ||
        (service !== 'git-upload-pack' && service !== 'git-receive-pack')
    )
        throw new WorkspaceError('Invalid Git request');
    if (base.gitHidden) throw new WorkspaceError('Branch unavailable in Git', 404);
    return withRepo(repo, base, async (git) => {
        // The project URL exposes committed refs only. A scoped repository is used only by the internal smoke harness.
        const others = repo.branch ? [] : (await repo.refs()).filter((row) => row.key);
        const loaded = new Set([base.pack]);
        for (const row of others) {
            if (!row.commit || row.gitHidden) continue;
            if (!loaded.has(row.pack)) {
                await git(['index-pack', '--stdin'], await repo.read(row.pack));
                loaded.add(row.pack);
            }
            await git(['update-ref', 'refs/heads/' + row.name, row.commit]);
        }
        let input = await limitedBody(request, 10000000);
        if (request.headers.get('content-encoding') === 'gzip')
            input = await promisify(gunzip)(input, { maxOutputLength: 10000000 }).catch(() => {
                throw new WorkspaceError(
                    'Invalid compressed Git request or expanded size exceeds 10 MB',
                    400
                );
            });
        const execute = () =>
            git(
                [
                    service.slice(4),
                    '--stateless-rpc',
                    ...(advertise ? ['--advertise-refs'] : []),
                    '.'
                ],
                input
            );
        if (advertise || service !== 'git-receive-pack')
            return result(service, advertise, await execute());
        // Git probes the HTTP connection with a flush-only POST before streaming
        // packs larger than http.postBuffer. It carries no ref update.
        if (input.length === 4 && input.equals(Buffer.from('0000')))
            return result(service, false, Buffer.alloc(0));
        const { refs, capabilities } = commands(input);
        function reject(reason: string) {
            if (!capabilities.some((c) => c === 'report-status' || c === 'report-status-v2'))
                throw new WorkspaceError(reason, 409);
            const status =
                packet('unpack ok\n') +
                refs.map((r) => packet('ng ' + r.ref + ' ' + reason + '\n')).join('') +
                '0000';
            return result(
                'git-receive-pack',
                false,
                Buffer.from(
                    capabilities.includes('side-band-64k')
                        ? packet('\x01' + status) + '0000'
                        : status
                )
            );
        }
        if (refs.length !== 1) return reject('Push one branch at a time');
        const change = refs[0];
        if (!change.ref.startsWith('refs/heads/')) return reject('Only branches are supported');
        const name = change.ref.slice(11);
        if (change.next === zero) return reject('Deleting project branches is disabled');
        if (repo.branch && name !== branchName(repo, base))
            return reject('Use the project Git URL for other branches');
        const existing = others.find((r) => r.name === name);
        if (existing?.gitHidden) return reject('Restore this branch in Studio before pushing');
        const target = existing ? repo.at(existing.key) : repo;
        const current = existing ? await target.head() : base;
        const creating = !existing && name !== branchName(repo, base);
        try {
            if (creating) {
                validateBranch(name);
                if (
                    others.some(
                        (r) => name.startsWith(r.name + '/') || r.name.startsWith(name + '/')
                    )
                )
                    return reject('Conflicting branch name');
            } else {
                if (current.dirty) return reject('Commit the shared draft in Studio first');
                if (
                    change.old !== (current.commit || zero) ||
                    (existing && current.version !== existing.version)
                )
                    return reject('Branch advanced. Fetch and retry');
            }
            if (creating && change.old !== zero) return reject('Unknown source branch');
            const bytes = await execute();
            const tip = (await git(['rev-parse', '--verify', change.ref + '^{commit}']))
                .toString()
                .trim();
            if (tip !== change.next) return reject('Git did not accept the requested commit');
            if (change.old !== zero) {
                try {
                    await git(['merge-base', '--is-ancestor', change.old, tip]);
                } catch {
                    return reject('Non-fast-forward update. Merge locally and retry');
                }
            }
            const files = await importTree(target, git, tip);
            const lastPush = push && {
                by: push.by,
                commit: tip,
                version: creating ? 1 : current.version + 1
            };
            let written: Head;
            if (creating) {
                const pack = await repo.put(
                    await git(['pack-objects', '--stdout', '--revs'], tip + '\n')
                );
                written = await repo.createNamed(name, { commit: tip, pack, files, lastPush });
            } else written = await advance(target, current, git, tip, files, undefined, lastPush);
            push?.changed(written);
            return result(service, false, bytes);
        } catch (error) {
            if (error instanceof WorkspaceError) return reject(error.message);
            if ((error as { code?: number }).code === 11000)
                return reject('Concurrent branch creation. Fetch and retry');
            throw error;
        }
    });
}
export async function forkSource(
    source: Repository,
    target: Repository,
    pinned?: { source: string; pack?: string }
) {
    const base = await source.head();
    const commit = pinned?.source ?? base.commit;
    const blank = await target.head();
    if (blank.version) throw conflict();
    if (!commit) return target.save(blank, { files: [], dirty: false });
    if (!/^[a-f0-9]{40}$/.test(commit)) throw new WorkspaceError('Invalid source revision');
    return withRepo(source, { ...base, pack: pinned?.pack ?? base.pack, commit }, async (git) =>
        advance(target, blank, git, commit, await importTree(source, git, commit))
    );
}
