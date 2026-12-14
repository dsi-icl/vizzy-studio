import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import {
    checkPath,
    conflict,
    validateTree,
    WorkspaceError,
    type Head,
    type Repository
} from './store';

const branchName = (repo: Repository) => (repo.branch ? 'stage-' + repo.branch : 'main');
const ref = (repo: Repository) => 'refs/heads/' + branchName(repo);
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
            '--initial-branch=' + branchName(repo),
            '--object-format=sha1'
        ]);
        if (base.commit) {
            await git(['index-pack', '--stdin'], await repo.read(base.pack));
            await git(['update-ref', ref(repo), base.commit]);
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
    files: Head['files']
) {
    const pack = await repo.put(await git(['pack-objects', '--stdout', '--revs'], commit + '\n'));
    return repo.save(base, {
        commit,
        pack,
        dirty: false,
        files: files.map(({ path, hash, size }) => ({ path, hash, size }))
    });
}
export function commitFiles(repo: Repository, base: Head, message: string) {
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
        return advance(repo, base, git, commit, base.files);
    });
}
export function history(repo: Repository, base: Head) {
    if (!base.commit) return Promise.resolve([]);
    return withRepo(repo, base, async (git) =>
        (await git(['log', '-50', '--format=%H %s', ref(repo)])).toString().trim().split('\n')
    );
}
async function importTree(repo: Repository, git: Git, commit: string) {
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
export function gitHttp(repo: Repository, base: Head, request: Request, path: string) {
    const advertise = request.method === 'GET' && path === 'info/refs';
    const service = advertise ? new URL(request.url).searchParams.get('service') : path;
    if (
        (!advertise && request.method !== 'POST') ||
        (service !== 'git-upload-pack' && service !== 'git-receive-pack')
    )
        throw new WorkspaceError('Invalid Git request');
    const receive = service === 'git-receive-pack';
    return withRepo(repo, base, async (git) => {
        let input = await limitedBody(request, 10000000);
        if (request.headers.get('content-encoding') === 'gzip')
            input = gunzipSync(input, { maxOutputLength: 10000000 });
        if (receive && !advertise) {
            if (base.dirty) throw conflict();
            const length = parseInt(input.subarray(0, 4).toString(), 16);
            const command = input.subarray(4, length).toString().split('\0')[0].trim();
            const match =
                /^([a-f0-9]{40}) ([a-f0-9]{40}) refs\/heads\/(main|stage-[a-f0-9]{32})$/.exec(
                    command
                );
            if (
                !match ||
                match[3] !== branchName(repo) ||
                match[1] !== (base.commit || '0'.repeat(40)) ||
                /^0+$/.test(match[2]) ||
                input.subarray(length, length + 4).toString() !== '0000'
            )
                throw conflict();
        }
        const bytes = await git(
            [service.slice(4), '--stateless-rpc', ...(advertise ? ['--advertise-refs'] : []), '.'],
            input
        );
        if (receive && !advertise) {
            const commit = (await git(['rev-parse', '--verify', ref(repo)])).toString().trim();
            if (commit !== base.commit) {
                if (base.commit) await git(['merge-base', '--is-ancestor', base.commit, commit]);
                await advance(repo, base, git, commit, await importTree(repo, git, commit));
            }
        }
        const line = '# service=' + service + '\n';
        const prefix = advertise
            ? (line.length + 4).toString(16).padStart(4, '0') + line + '0000'
            : '';
        return new Response(new Uint8Array(Buffer.concat([Buffer.from(prefix), bytes])), {
            headers: {
                'cache-control': 'no-store',
                'content-type':
                    'application/x-' + service + (advertise ? '-advertisement' : '-result')
            }
        });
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
