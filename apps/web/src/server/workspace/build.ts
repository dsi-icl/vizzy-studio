import { manifest, type Settings } from '~/lib/workspace';

import compiler from '../../../../../packages/sdk/compiler.js?raw';
import sdk from '../../../../../packages/sdk/index.js?raw';
import { compileGuest } from './isolate';
import type { LibraryIndex } from './library';
import { parameters } from './parameters';
import { editorLimit, digest, WorkspaceError, type Head, type Repository } from './store';

export async function compile(files: Map<string, string>, settings?: Settings) {
    const config = manifest(files, settings);
    const fields = config.entries.map((e) =>
        e.kind === 'slide' || e.kind === 'element'
            ? parameters(files.get(e.path)!, e.path)
            : undefined
    );
    if (config.entries.length > 32) throw new WorkspaceError('Maximum 32 entry points');
    const response = (await compileGuest(compiler, {
        sources: [...files],
        entries: config.entries,
        sdk
    })) as {
        error?: string;
        output?: {
            dependencies: string[];
            code: string;
            map?: { sources: string[]; mappings: string };
        }[];
    };
    if (typeof response?.error === 'string')
        throw new WorkspaceError(response.error.slice(0, 600), 422);
    const output = response?.output;
    if (
        !Array.isArray(output) ||
        output.length !== config.entries.length ||
        output.some(
            (p) =>
                typeof p?.code !== 'string' ||
                !Array.isArray(p.dependencies) ||
                p.dependencies.some((d) => !files.has(d)) ||
                (p.map &&
                    (!Array.isArray(p.map.sources) ||
                        p.map.sources.some((v) => typeof v !== 'string') ||
                        typeof p.map.mappings !== 'string'))
        )
    )
        throw new WorkspaceError('Invalid compiler result', 422);
    const programs = config.entries.map((entry, i) => ({
        ...entry,
        parameters: fields[i],
        storage: entry.kind === 'backend' || entry.kind === 'task' ? 1 : undefined,
        dependencies: output[i].dependencies,
        code: output[i].code,
        map: output[i].map
    }));
    return {
        sdk: config.sdk,
        assets: Object.fromEntries(
            [...files]
                .filter(([path]) => path.startsWith('assets/'))
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([path, text]) => [path, digest(text)])
        ),
        programs,
        schedules: config.schedules,
        ...(config.services ? { services: config.services } : {}),
        ...(config.boundTasks?.length ? { boundTasks: config.boundTasks } : {})
    };
}
// Older immutable releases predate the optional asset index.
type Compiled = Awaited<ReturnType<typeof compile>>;
export type Bundle = Omit<Compiled, 'assets'> &
    Partial<Pick<Compiled, 'assets'>> & {
        assetParts?: Record<string, string[]>;
        configVersion?: number;
        assetSizes?: Record<string, number>;
        library?: Settings['library'];
        media?: LibraryIndex;
    };
export async function indexLargeAssets(
    repo: Pick<Repository, 'read' | 'put'>,
    entries: Head['files']
) {
    const parts: Record<string, string[]> = Object.create(null);
    for (const f of entries
        .filter((f) => f.path.startsWith('assets/') && f.size > editorLimit)
        .sort((a, b) => (a.path < b.path ? -1 : 1))) {
        const bytes = await repo.read(f.hash);
        const hashes: string[] = [];
        for (let start = 0; start < bytes.length; start += editorLimit)
            hashes.push(await repo.put(bytes.subarray(start, start + editorLimit)));
        parts[f.path] = hashes;
    }
    return parts;
}
export async function buildRevision(
    repo: Repository,
    base: Head,
    config: { version: number; value: Settings },
    draft = false
) {
    if (!draft && (base.dirty || !base.commit))
        throw new WorkspaceError('Commit all changes before building', 409);
    if (base.files.some((f) => f.path === 'vizzy.json'))
        throw new WorkspaceError(
            'Unrecognised legacy settings. Review the file, save schedules in Studio and remove the legacy file before building.'
        );
    const assetParts = await indexLargeAssets(repo, base.files);
    const files = await repo.source(base.files.filter((f) => !assetParts[f.path]));
    let bundle;
    try {
        bundle = await compile(files, config.value);
    } catch (e) {
        if (e instanceof WorkspaceError) throw e;
        throw new WorkspaceError(
            e instanceof Error ? e.message.slice(0, 500) : 'Build failed',
            422
        );
    }
    const assetSizes = Object.fromEntries(
        base.files.filter((f) => f.path.startsWith('assets/')).map((f) => [f.path, f.size])
    );
    const media = config.value.library
        ? await (await import('./library')).indexLibrary(repo, config.value.library)
        : undefined;
    const hash = await repo.put(
        Buffer.from(
            JSON.stringify({
                ...bundle,
                assetSizes,
                library: config.value.library,
                media,
                ...(Object.keys(assetParts).length ? { assetParts } : {}),
                configVersion: config.version,
                ...(draft ? { draftVersion: base.version } : {}),
                commit: base.commit
            })
        )
    );
    return {
        hash,
        commit: base.commit,
        programs: bundle.programs.map((p) => ({
            kind: p.kind,
            name: p.name,
            parameters: p.parameters
        })),
        schedules: bundle.schedules
    };
}
