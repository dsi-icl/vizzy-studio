import { Button } from '@repo/ui/components/button';
import { useQuery } from '@tanstack/react-query';
import { useLocation, createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { WorkspaceSchedules } from '~/components/WorkspaceSchedules';
import { workspace, type Tree } from '~/lib/workspaceClient';
import type { deployment } from '~/server/workspace/deployment';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/runtime')({
    component: Runtime
});
type RuntimeReport = Awaited<ReturnType<typeof deployment>>;
function Runtime() {
    const { projectId } = Route.useParams();
    const branch = useLocation({
        select: (loc) => new URLSearchParams(loc.searchStr).get('branch')
    });
    const source = branch && /^[a-f0-9]{32}$/.test(branch) ? projectId + ':' + branch : projectId;
    const tree = useQuery({
        queryKey: ['runtime-tree', source],
        queryFn: () => workspace<Tree>(source, 'tree')
    });
    return (
        <div className="space-y-4">
            <section id="settings" className="rounded-lg border bg-muted/20 p-4 text-sm">
                <h3 className="font-semibold">Task schedules and feeds</h3>
                {tree.data ? (
                    <>
                        <p className="my-2 break-words text-muted-foreground">
                            Editing <code>{tree.data.refName ?? 'main'}</code> ·{' '}
                            {tree.data.commit ? (
                                <code title={tree.data.commit}>
                                    {tree.data.commit.slice(0, 10)}
                                </code>
                            ) : (
                                'No Git commit'
                            )}
                            {tree.data.dirty ? ' · Uncommitted changes' : ''}. Schedules apply to
                            the next release from <code>{tree.data.refName ?? 'main'}</code>.
                            Project feed changes take effect on the next tick.
                        </p>
                        <WorkspaceSchedules
                            key={source}
                            project={source}
                            services={tree.data.entries
                                .filter((e) => e.kind === 'service')
                                .map((e) => e.name)}
                            tasks={tree.data.entries
                                .filter((e) => e.kind === 'task')
                                .map((e) => e.name)}
                        />
                    </>
                ) : tree.isError ? (
                    <p role="alert">Could not load source settings.</p>
                ) : (
                    <p>Loading source settings…</p>
                )}
            </section>
            <RuntimePanel id={projectId} key={projectId} />
        </div>
    );
}
function History({ run }: { run?: RuntimeReport['current'][number] }) {
    const rows = run?.history;
    if (!rows?.length) return null;
    const total = rows.reduce((n, r) => n + r.writes, 0);
    return (
        <details className="mt-2 text-sm">
            <summary className="cursor-pointer">
                Last hour · {total} attempts · {Math.max(...rows.map((r) => r.peakMs))} ms peak ·{' '}
                {rows.reduce((n, r) => n + r.errors, 0)} errors
            </summary>
            <div className="max-h-60 overflow-auto">
                <table className="w-full text-right tabular-nums">
                    <thead>
                        <tr>
                            {[
                                'Minute',
                                'Generation',
                                'Attempts',
                                'Errors',
                                'Mean ms',
                                'Peak ms',
                                'Queue peak'
                            ].map((h) => (
                                <th className="p-2" key={h}>
                                    {h}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {[...rows].reverse().map((r) => (
                            <tr key={r.at} className="border-t">
                                <td>{new Date(r.at).toLocaleTimeString()}</td>
                                <td>{r.generation}</td>
                                <td>{r.writes}</td>
                                <td>{r.errors}</td>
                                <td>{(r.totalMs / r.writes).toFixed(1)}</td>
                                <td>{r.peakMs}</td>
                                <td>{r.backlog}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </details>
    );
}
function Deployment({
    data,
    id,
    refresh
}: {
    data: RuntimeReport;
    id: string;
    refresh: () => void;
}) {
    const [busy, setBusy] = useState(false);
    const branch = useLocation({
        select: (loc) => new URLSearchParams(loc.searchStr).get('branch')
    });
    const primary = data.stages.find((s) => s.primary);
    function revision(commit: string | null) {
        if (!commit) return <span className="block text-muted-foreground">Unpublished</span>;
        const problem = data.revisions.find((r) => r.commit === commit)?.problem;
        const pin = data.pins.find((p) => p.commit === commit);
        return (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span title={commit}>
                    Presentation <code>{commit.slice(-8)}</code>
                </span>
                {problem && (
                    <span role="alert" className="font-medium text-destructive">
                        {problem}. Check the release archive before relaunching.
                    </span>
                )}
                {pin ? (
                    <>
                        <a
                            className="underline"
                            href={'/quarry/projects/' + id + '/runtime?revision=' + commit}
                            title={pin.source}
                        >
                            Git <code>{pin.source.slice(0, 10)}</code>
                        </a>
                        <span title={pin.artifact}>
                            Build <code>{pin.artifact.slice(0, 10)}</code>
                        </span>
                        <span>Settings {pin.settings ?? '—'}</span>
                    </>
                ) : (
                    !problem && <span>Canvas only</span>
                )}
            </div>
        );
    }
    async function control(
        service: RuntimeReport['services'][number],
        action: 'pause' | 'restart' | 'resume'
    ) {
        if (!primary?.commit || busy) return;
        if (
            !window.confirm(
                action === 'pause'
                    ? 'Pause ' +
                          service.name +
                          ' across the project? The pause persists across publication. Other consumers can still use shared feeds.'
                    : action === 'restart'
                      ? 'Restart ' + service.name + ' from its last compatible checkpoint?'
                      : 'Resume ' + service.name + '?'
            )
        )
            return;
        setBusy(true);
        try {
            await workspace(id, 'runtime/services', 'POST', {
                release: primary.commit,
                name: service.name,
                version: service.run?.controlVersion ?? null,
                requestId: crypto.randomUUID(),
                action
            });
            toast.success('Service control recorded');
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            refresh();
            setBusy(false);
        }
    }
    return (
        <section aria-label="Current deployment" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-base font-semibold">Published stages</h3>
                <div className="flex gap-4 underline">
                    <a href={'/quarry/projects/' + id + '/commits'}>Stages</a>
                    <a
                        href={
                            '/quarry/projects/' +
                            id +
                            '/code' +
                            (branch ? '?branch=' + encodeURIComponent(branch) : '')
                        }
                    >
                        Code
                    </a>
                </div>
            </div>
            <div className="divide-y rounded-lg border">
                {data.stages.map((s) => (
                    <div key={s.id} className="space-y-1 p-3">
                        <strong>{s.name}</strong>
                        {s.primary && (
                            <span className="ml-2 text-muted-foreground">
                                Default · project service source
                            </span>
                        )}
                        {revision(s.commit)}
                    </div>
                ))}
            </div>
            <h3 className="text-base font-semibold">Project services</h3>
            <p className="text-muted-foreground">
                {data.workers.length
                    ? data.workers.map((w) => w.node + ' · ' + w.free + ' free slots').join(' / ')
                    : 'No execution workers advertising capacity'}
            </p>
            {!data.services.length && (
                <p className="text-muted-foreground">
                    No services configured on the published default stage.
                </p>
            )}
            {data.services.map((s) => (
                <section key={s.name} className="space-y-2 rounded-lg border p-3">
                    <div className="flex flex-wrap items-center gap-3">
                        <strong>{s.name}</strong>
                        <span className="rounded bg-muted px-2 py-1">{s.status}</span>
                        <span>
                            {s.mode === 'always' ? 'Always on' : 'On demand'} · checkpoint v
                            {s.version}
                        </span>
                        {data.canControl && (
                            <div className="ml-auto flex gap-2">
                                <Button
                                    size="xs"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => control(s, s.run?.paused ? 'resume' : 'pause')}
                                >
                                    {s.run?.paused ? 'Resume' : 'Pause'}
                                </Button>
                                {!s.run?.paused && (
                                    <Button
                                        disabled={busy}
                                        size="xs"
                                        variant="outline"
                                        onClick={() => control(s, 'restart')}
                                    >
                                        Restart
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
                    <p>
                        Owner {s.run?.active ? s.run.workerNode || 'unknown' : '—'} · Generation{' '}
                        {s.run?.generation ?? 0} · Recoveries {s.run?.recoveries ?? 0} · Pending{' '}
                        {s.run?.pending ?? 0}
                    </p>
                    <p className="text-muted-foreground">
                        {s.run?.updated
                            ? 'Last checkpoint ' +
                              new Date(s.run.updated).toLocaleString() +
                              ' · Git ' +
                              (s.run.source?.slice(0, 10) ?? 'unknown')
                            : 'No checkpoint yet'}
                    </p>
                    {s.warm && (
                        <p>
                            {s.standby
                                ? 'Standby ' +
                                  s.standby.node +
                                  ' acknowledged checkpoint ' +
                                  s.standby.sequence
                                : 'No recent standby acknowledgement'}
                        </p>
                    )}
                    <History run={s.run} />
                </section>
            ))}
            <h3 className="text-base font-semibold">Bound walls</h3>
            {!data.walls.length && (
                <p className="text-muted-foreground">No Gallery or signage bindings.</p>
            )}
            {data.walls.map((w) => (
                <div className="space-y-1 rounded-lg border p-3" key={w.id}>
                    <strong>{w.name || w.id}</strong> · {w.source} · {w.connected ?? 0} connected
                    screens
                    {!data.stages.some((s) => s.commit === w.commit) && (
                        <span className="ml-2 text-amber-600">Earlier revision</span>
                    )}
                    {revision(w.commit)}
                    <History
                        run={data.current.find((r) => r.id === w.commit + ':backend:' + w.id)}
                    />
                    {data.pins.some((p) => p.commit === w.commit && p.backend) && (
                        <p className="text-muted-foreground">
                            {(() => {
                                const run = data.current.find(
                                    (r) => r.id === w.commit + ':backend:' + w.id
                                );
                                return (
                                    'Wall backend · ' +
                                    (run?.active
                                        ? (run.ready ? 'Owner ' : 'Starting on ') +
                                          (run.workerNode || 'unknown')
                                        : run?.updated
                                          ? 'Lease expired'
                                          : 'Waiting for worker') +
                                    ' · ' +
                                    (run?.pending ?? 0) +
                                    ' pending commands'
                                );
                            })()}
                        </p>
                    )}
                </div>
            ))}
        </section>
    );
}
function PinnedSource({ id, commit }: { id: string; commit: string }) {
    const [path, setPath] = useState('');
    const { data, error } = useQuery({
        queryKey: ['pinned-source', id, commit, path],
        queryFn: () =>
            workspace<{
                source: string;
                files: { path: string; size: number; preview: boolean }[];
                text: string | null;
            }>(
                id,
                'pinned-source?commit=' + commit + (path ? '&path=' + encodeURIComponent(path) : '')
            ),
        retry: false
    });
    return (
        <section className="space-y-2 rounded-lg border p-3">
            <h3 className="font-semibold">Archived source · {commit.slice(-8)}</h3>
            {error ? (
                <p role="alert">{error.message}</p>
            ) : data ? (
                <>
                    <p className="font-mono break-all">{data.source}</p>
                    <select
                        aria-label="Archived file"
                        className="max-w-full rounded border bg-background p-2"
                        value={path}
                        onChange={(e) => setPath(e.target.value)}
                    >
                        <option value="">Choose a file</option>
                        {data.files.map((f) => (
                            <option key={f.path} disabled={!f.preview} value={f.path}>
                                {f.path}
                                {!f.preview ? ' (too large to preview)' : ''}
                            </option>
                        ))}
                    </select>
                    {data.text !== null && (
                        <pre className="max-h-96 overflow-auto rounded bg-muted p-3">
                            {data.text}
                        </pre>
                    )}
                </>
            ) : (
                <p>Reading archived Git commit…</p>
            )}
        </section>
    );
}
function RuntimePanel({ id }: { id: string }) {
    const revision = useLocation({
        select: (loc) => new URLSearchParams(loc.searchStr).get('revision')
    });
    const { data, error, refetch } = useQuery({
        queryKey: ['workspace-runtime', id],
        queryFn: () => workspace<RuntimeReport>(id, 'runtime'),
        refetchInterval: 5000
    });
    if (error) return <p role="alert">Could not load runtime activity.</p>;
    if (!data) return <p>Loading runtime activity…</p>;
    const { limits, recent } = data;
    const time = (value: number | null) =>
        value === null ? '—' : new Date(value).toLocaleString();
    return (
        <section
            aria-label="Runtime activity"
            className="space-y-2 overflow-x-auto rounded border p-3 text-sm"
        >
            {revision && <PinnedSource key={revision} id={id} commit={revision} />}
            <Deployment data={data} id={id} refresh={() => void refetch()} />
            <h3 className="font-medium">Runtime activity · latest 50 leases</h3>
            <p>
                Per project on each gateway · {limits.backend} persistent backends or services,{' '}
                {limits.preview} preview processes and {limits.request} concurrent tasks or function
                calls. Each guest gets up to one CPU and 256 MiB, with {limits.budgetMs / 1000}{' '}
                seconds per exchange. Requests allow {limits.input} bytes in and {limits.output}{' '}
                bytes out. Guests have no direct network access.
            </p>
            <p>
                Current gateway · {limits.free} of {limits.capacity} slots free · {limits.reserve}{' '}
                protected from previews. This project uses {limits.projectProduction} production and{' '}
                {limits.projectPreview} preview processes. Worker previews use {limits.previewCount}{' '}
                of {limits.previewCapacity} slots.
            </p>
            <h3 className="font-medium">Guest console · latest 32 calls with output</h3>
            <p>Shared with project editors for up to one hour. Avoid logging sensitive data.</p>
            <div className="max-h-64 overflow-auto rounded bg-muted p-2 font-mono text-xs">
                {!data.events.length
                    ? 'No guest output yet.'
                    : data.events.map((event, i) => (
                          <div className="border-b py-1" key={event.at + '-' + i}>
                              <div>
                                  {time(event.at)} · {event.path} · {event.target} ·{' '}
                                  {event.artifact.slice(0, 12)}
                              </div>
                              <pre className="break-all whitespace-pre-wrap">
                                  {event.logs.join('\n')}
                              </pre>
                              {event.exception && (
                                  <p className="break-all text-destructive">
                                      {event.location} {event.exception}
                                  </p>
                              )}
                          </div>
                      ))}
            </div>
            {data.media && (
                <section aria-label="Media processing">
                    <h3 className="font-medium">Unindexed project uploads</h3>
                    <p>
                        {data.media.processing} processing · {data.media.queued} queued ·{' '}
                        {data.media.indexing} indexing · {data.media.retry} waiting to retry ·{' '}
                        {data.media.failed} failed tiling
                    </p>
                </section>
            )}
            <h3 className="font-medium">Leases</h3>
            {!recent.length ? (
                <p>No leases recorded yet.</p>
            ) : (
                <table className="w-full text-left text-xs">
                    <thead>
                        <tr>
                            {[
                                'Release / service',
                                'Lease',
                                'Last checkpoint',
                                'Resumes',
                                'Last failure'
                            ].map((h) => (
                                <th key={h} className="p-2">
                                    {h}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {recent.map((r) => (
                            <tr key={r.id} className="border-t">
                                <td className="p-2 font-mono">
                                    {r.id}
                                    {r.source && (
                                        <div>
                                            VFS {r.source} · Release {r.release} · Generation{' '}
                                            {r.generation}
                                        </div>
                                    )}
                                    {data.canControl &&
                                        r.id.includes(':task:') &&
                                        r.controlVersion && (
                                            <div>
                                                {r.status} · {r.progress ?? 0}%{' '}
                                                <Button
                                                    size="xs"
                                                    variant="outline"
                                                    onClick={async () => {
                                                        const action =
                                                            r.status === 'cancelled'
                                                                ? 'restart'
                                                                : 'cancel';
                                                        if (
                                                            action === 'cancel' &&
                                                            !window.confirm(
                                                                'Discard this task checkpoint and stop this schedule until restarted? Saved records remain.'
                                                            )
                                                        )
                                                            return;
                                                        try {
                                                            await workspace(
                                                                id,
                                                                'runtime/tasks',
                                                                'POST',
                                                                {
                                                                    run: r.id,
                                                                    controlVersion:
                                                                        r.controlVersion,
                                                                    action
                                                                }
                                                            );
                                                        } catch (e) {
                                                            window.alert((e as Error).message);
                                                        } finally {
                                                            void refetch();
                                                        }
                                                    }}
                                                >
                                                    {r.status === 'cancelled'
                                                        ? 'Restart'
                                                        : 'Cancel schedule'}
                                                </Button>
                                            </div>
                                        )}
                                </td>
                                <td>
                                    {r.status === 'cancelled'
                                        ? 'Stopped'
                                        : r.active
                                          ? 'Held'
                                          : r.error
                                            ? 'Retry due ' + time(r.due)
                                            : r.id.includes(':task:')
                                              ? 'Next due ' + time(r.due)
                                              : 'Inactive'}
                                    {r.active && (
                                        <div>
                                            {r.workerNode ?? 'Unnamed worker'} · expires{' '}
                                            {time(r.expires)}
                                        </div>
                                    )}
                                    {r.pending > 0 && <div>{r.pending} pending commands</div>}
                                </td>
                                <td>
                                    {time(r.updated)}{' '}
                                    {r.durationMs !== null && '· ' + r.durationMs + ' ms'}
                                </td>
                                <td>
                                    {r.recoveries} {r.resumed && time(r.resumed)}
                                </td>
                                <td>
                                    {r.lastFailure
                                        ? r.lastFailure +
                                          ' · ' +
                                          time(r.failedAt) +
                                          ' (' +
                                          r.failures +
                                          ' total)'
                                        : '—'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}
