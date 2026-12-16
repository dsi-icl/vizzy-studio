import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';

import { workspace } from '~/lib/workspaceClient';
import type { deployment } from '~/server/workspace/deployment';

export function ProjectDeployment({ id }: { id: string }) {
    const { data, error } = useQuery({
        queryKey: ['workspace-runtime', id],
        queryFn: () => workspace<Awaited<ReturnType<typeof deployment>>>(id, 'runtime'),
        refetchInterval: 30000
    });
    const stage = data?.stages.find((s) => s.primary);
    const pin = data?.pins.find((p) => p.commit === stage?.commit);
    const issues = data?.revisions.filter((r) => r.problem);
    const older = data?.walls.filter((w) => !data.stages.some((s) => s.commit === w.commit)).length;
    return (
        <section aria-label="Publication overview" className="mb-5 rounded-lg border p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Publication overview</h3>
                <Link
                    to="/quarry/projects/$projectId/runtime"
                    params={{ projectId: id }}
                    className="underline"
                >
                    View runtime
                </Link>
            </div>
            {error ? (
                <p role="alert">Unable to refresh publication status.</p>
            ) : !data ? (
                <p>Checking publications…</p>
            ) : (
                <>
                    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                        <span>
                            {stage?.name ?? 'Default stage'} ·{' '}
                            {stage?.commit ? (
                                <code title={stage.commit}>{stage.commit.slice(-8)}</code>
                            ) : (
                                'Unpublished'
                            )}
                        </span>
                        {stage?.commit &&
                            (pin ? (
                                <span>
                                    Git <code title={pin.source}>{pin.source.slice(0, 10)}</code>
                                </span>
                            ) : (
                                !issues?.some((i) => i.commit === stage.commit) && (
                                    <span>Canvas only</span>
                                )
                            ))}
                        <span>Bound walls · {data.walls.length}</span>
                        <span>
                            Running services ·{' '}
                            {data.services.filter((s) => s.status === 'Running').length}/
                            {data.services.length}
                        </span>
                    </div>
                    {!!older && (
                        <p className="mt-2 text-amber-600">Walls on earlier revisions · {older}</p>
                    )}
                    {issues?.map((r) => (
                        <p key={r.commit} className="mt-2 text-destructive" role="alert">
                            {r.commit.slice(-8)} · {r.problem}
                        </p>
                    ))}
                </>
            )}
        </section>
    );
}
