import { z } from '~/lib/zod';

import { invokeForProject } from './isolate';
import { readBundle } from './runs';
import { WorkspaceError, type Repository } from './store';
import { decodeTrace, type Trace } from './trace';

const schema = z
    .object({
        artifact: z.string().regex(/^[a-f0-9]{64}$/),
        path: z.string().max(256),
        sample: z
            .object({
                input: z.unknown().optional(),
                state: z.unknown().optional(),
                records: z
                    .array(
                        z.object({
                            name: z.string(),
                            key: z.string(),
                            scope: z.enum(['wall', 'project']),
                            version: z.string(),
                            value: z.unknown()
                        })
                    )
                    .max(256)
                    .default([]),
                tasks: z.record(z.string(), z.unknown()).default({})
            })
            .strict()
    })
    .strict();

// Only the supplied fixtures enter the VM. No production leases, feeds or store access.
export async function debugInvocation(repo: Repository, request: unknown) {
    const { artifact, path, sample } = schema.parse(request);
    const bundle = await readBundle(repo, artifact);
    const entry = bundle.programs?.find(
        (p) => p.path === path && ['backend', 'service', 'task', 'function'].includes(p.kind)
    );
    if (!entry) throw new WorkspaceError('Build the selected server entry first', 404);
    const event = sample.input && typeof sample.input === 'object' ? sample.input : {};
    const args =
        entry.kind === 'service'
            ? [sample.state ?? {}, { type: 'start', now: Date.now(), feeds: {}, ...event }]
            : entry.kind === 'backend'
              ? [
                    sample.state ?? {},
                    {
                        type: 'start',
                        wall: 'preview',
                        commands: [],
                        now: Date.now(),
                        transitions: [],
                        feeds: {},
                        ...event
                    },
                    sample.records
                ]
              : entry.kind === 'task'
                ? [
                      { task: entry.name, run: 'preview', operation: 'preview', ...event },
                      sample.state,
                      sample.records.filter((r) => r.scope === 'project')
                  ]
                : [sample.input, sample.state, sample.tasks];
    let trace: Trace = { logs: [] };
    const start = performance.now();
    try {
        const output = await invokeForProject(
            repo.id,
            entry.code,
            (p) => {
                trace = decodeTrace(entry, p);
            },
            ...args
        );
        return { durationMs: Math.round(performance.now() - start), ...trace, output };
    } catch (e) {
        if (e instanceof WorkspaceError && trace.exception)
            return { durationMs: Math.round(performance.now() - start), ...trace };
        throw e;
    }
}
