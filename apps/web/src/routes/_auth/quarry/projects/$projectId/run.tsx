import {
    ArrowCounterClockwiseIcon,
    CaretDownIcon,
    CaretRightIcon,
    CodeIcon,
    CopyIcon,
    LockIcon,
    PauseIcon,
    PlayIcon,
    TerminalWindowIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@repo/ui/components/sheet';
import { Skeleton, SkeletonRows } from '@repo/ui/components/skeleton';
import { Status } from '@repo/ui/components/status';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@repo/ui/components/tabs';
import { keepPreviousData, useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useLocation } from '@tanstack/react-router';
import { Fragment, useState } from 'react';
import { toast } from 'sonner';

import {
    Leases,
    ServiceDetails,
    Table,
    time,
    type Report,
    type Run,
    type Service
} from '~/components/RunDetails';
import { STUDIO_PAGE } from '~/components/StudioShell';
import { ProjectFeeds, ServiceModes, TaskSchedules } from '~/components/WorkspaceSchedules';
import { isAdmin } from '~/lib/authz';
import { workspace, type Tree } from '~/lib/workspaceClient';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/run')({
    component: RunPage
});

type Event = Report['events'][number];

const short = (value: number | null | undefined) =>
    value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';

/** S17 Run: the project's server code, for administrators (decision 60). */
function RunPage() {
    const { data: user } = useSuspenseQuery(authQueryOptions());
    if (!isAdmin(user?.role))
        return (
            <div className={STUDIO_PAGE}>
                <EmptyState
                    icon={LockIcon}
                    title="Run is for administrators"
                    body="Services, tasks and their logs are managed by the site’s administrators. Ask one of them if you need the role."
                />
            </div>
        );
    return <Runtime />;
}

function useSearch(name: string) {
    return useLocation({ select: (loc) => new URLSearchParams(loc.searchStr).get(name) });
}

function Runtime() {
    const { projectId } = Route.useParams();
    const branch = useSearch('branch');
    const revision = useSearch('revision');
    const source = branch && /^[a-f0-9]{32}$/.test(branch) ? projectId + ':' + branch : projectId;
    const [tab, setTab] = useState(revision ? 'files' : 'services');
    const [modes, setModes] = useState(false);
    const tree = useQuery({
        queryKey: ['runtime-tree', source],
        queryFn: () => workspace<Tree>(source, 'tree')
    });
    const report = useQuery({
        queryKey: ['workspace-runtime', projectId],
        queryFn: () => workspace<Report>(projectId, 'runtime'),
        refetchInterval: 5000
    });
    const services = tree.data?.entries.filter((e) => e.kind === 'service').map((e) => e.name);
    const tasks = tree.data?.entries.filter((e) => e.kind === 'task').map((e) => e.name);
    const data = report.data;
    const primary = data?.stages.find((s) => s.primary);
    const search = { branch: branch ?? undefined };

    if (report.isError)
        return (
            <div className={STUDIO_PAGE}>
                <ErrorNotice
                    title="Couldn't read what is running"
                    body={report.error.message}
                    onRetry={() => void report.refetch()}
                />
            </div>
        );
    if (!data || (!tree.data && !tree.isError))
        return (
            <div className={STUDIO_PAGE}>
                <Skeleton className="mb-8 h-12 w-64" />
                <SkeletonRows rows={5} />
            </div>
        );
    const taskRuns = data.recent.filter((r) => r.id.includes(':task:'));
    // Any file under server/ is server code: functions and the project backend count too.
    const serverCode = tree.data?.entries.some((e) =>
        ['backend', 'service', 'task', 'function'].includes(e.kind)
    );
    const empty =
        !serverCode &&
        !data.services.length &&
        !data.recent.length &&
        !data.pins.some((p) => p.backend);
    const problems = data.revisions.filter((r) => r.problem);
    return (
        <div className={STUDIO_PAGE}>
            <PageHead
                title="Run"
                description={
                    primary?.commit
                        ? 'Server code from the ' + primary.name + ' release'
                        : 'Nothing published yet. Server code runs from the published release.'
                }
                actions={
                    !empty && (
                        <Button variant="outline" onClick={() => setModes(true)}>
                            Modes…
                        </Button>
                    )
                }
            />
            {tree.isError && (
                <ErrorNotice
                    className="mt-6"
                    tone="warn"
                    title="Couldn't read the source"
                    body="Modes and schedules can’t be changed until it loads."
                    onRetry={() => void tree.refetch()}
                />
            )}
            {data.engine?.state === 'stopped' && (
                <ErrorNotice
                    className="mt-6"
                    title="Server code stopped on this server"
                    body={
                        data.engine.reason[0]!.toUpperCase() +
                        data.engine.reason.slice(1) +
                        '. No new guests start until the container engine answers again; Vizzy checks it and resumes on its own.'
                    }
                />
            )}
            {data.engine?.state === 'retrying' && (
                <ErrorNotice
                    className="mt-6"
                    tone="warn"
                    title="Container engine not answering"
                    body="The last guest did not start. Server code tries again shortly, waiting longer after each failure."
                />
            )}
            {problems.map((p) => (
                <ErrorNotice
                    key={p.commit}
                    className="mt-6"
                    title={p.problem}
                    body={
                        <>
                            Release <span className="font-mono">{p.commit.slice(-8)}</span>. Check
                            its archived source in Files before publishing again.
                        </>
                    }
                />
            ))}
            <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="mt-8">
                <TabsList className="max-w-full overflow-x-auto">
                    <TabsTrigger value="services">
                        Services <Count n={data.services.length} />
                    </TabsTrigger>
                    <TabsTrigger value="tasks">
                        Tasks <Count n={taskRuns.length} />
                    </TabsTrigger>
                    <TabsTrigger value="feeds">Feeds</TabsTrigger>
                    <TabsTrigger value="walls">
                        Walls <Count n={data.walls.length} />
                    </TabsTrigger>
                    <TabsTrigger value="activity">Activity</TabsTrigger>
                    <TabsTrigger value="files">Files</TabsTrigger>
                </TabsList>
                <TabsContent value="services" className="pt-6">
                    {/* Without server code only Services is empty; Walls and Activity still apply. */}
                    {empty ? (
                        <EmptyState
                            icon={CodeIcon}
                            title="No server code yet"
                            body="Add a file under server/ in Source to run a service or a scheduled task beside the presentation."
                            action={
                                <Button
                                    variant="outline"
                                    nativeButton={false}
                                    render={
                                        <Link
                                            to="/quarry/projects/$projectId/source"
                                            params={{ projectId }}
                                            search={search}
                                        />
                                    }
                                >
                                    Open Source
                                </Button>
                            }
                        />
                    ) : (
                        <Services
                            data={data}
                            id={projectId}
                            refresh={() => void report.refetch()}
                        />
                    )}
                </TabsContent>
                <TabsContent value="tasks" className="pt-6">
                    <Tasks
                        data={data}
                        runs={taskRuns}
                        id={projectId}
                        source={source}
                        names={tasks}
                        branchName={tree.data?.refName ?? 'main'}
                        refresh={() => void report.refetch()}
                    />
                </TabsContent>
                <TabsContent value="feeds" className="pt-6">
                    <ProjectFeeds project={source} />
                </TabsContent>
                <TabsContent value="walls" className="pt-6">
                    <Walls data={data} />
                </TabsContent>
                <TabsContent value="activity" className="pt-6">
                    <Activity data={data} />
                </TabsContent>
                <TabsContent value="files" className="pt-6">
                    <Files data={data} id={projectId} initial={revision} />
                </TabsContent>
            </Tabs>
            {services && (
                <ServiceModes
                    project={source}
                    services={services}
                    open={modes}
                    onOpenChange={setModes}
                />
            )}
        </div>
    );
}

function Count({ n }: { n: number }) {
    return <span className="text-text-3 tabular-nums">{n}</span>;
}

function serviceTone(status: string) {
    return status === 'Running'
        ? 'ok'
        : status === 'Retrying' || status === 'Lease expired'
          ? 'err'
          : status === 'Paused'
            ? 'warn'
            : 'neutral';
}

type Control = { service: Service; action: 'pause' | 'resume' | 'restart' };

function Services({ data, id, refresh }: { data: Report; id: string; refresh: () => void }) {
    const [control, setControl] = useState<Control>();
    const [logs, setLogs] = useState<string>();
    const [open, setOpen] = useState<string[]>([]);
    const primary = data.stages.find((s) => s.primary);
    const run = useMutation({
        mutationFn: ({ service, action }: Control) =>
            workspace(id, 'runtime/services', 'POST', {
                release: primary?.commit,
                name: service.name,
                version: service.run?.controlVersion ?? null,
                requestId: crypto.randomUUID(),
                action
            }),
        onSuccess: (_, { service, action }) => {
            toast.success(
                service.name +
                    (action === 'pause'
                        ? ' paused'
                        : action === 'resume'
                          ? ' resumed'
                          : ' restarting')
            );
            setControl(undefined);
        },
        onError: (e) => toast.error(e.message),
        onSettled: refresh
    });
    if (!data.services.length)
        return (
            <EmptyState
                icon={TerminalWindowIcon}
                title="No services running"
                body="A service runs from the published release once it has a mode. Choose one with Modes…"
            />
        );
    const checkpoint = control?.service.run?.updated;
    return (
        <>
            <Table head={['Name', 'State', 'Runs', 'Last checkpoint', 'Restarts', '']}>
                {data.services.map((s) => (
                    <Fragment key={s.name}>
                        <tr>
                            <td className="px-4 py-3">
                                <button
                                    type="button"
                                    aria-expanded={open.includes(s.name)}
                                    aria-label={'Details of ' + s.name}
                                    onClick={() =>
                                        setOpen((names) =>
                                            names.includes(s.name)
                                                ? names.filter((n) => n !== s.name)
                                                : [...names, s.name]
                                        )
                                    }
                                    className="-ml-1 inline-flex items-center gap-1.5 rounded-ctl px-1 font-mono hover:bg-raised"
                                >
                                    {open.includes(s.name) ? (
                                        <CaretDownIcon aria-hidden />
                                    ) : (
                                        <CaretRightIcon aria-hidden />
                                    )}
                                    {s.name}
                                </button>
                            </td>
                            <td className="px-4 py-3">
                                <Status tone={serviceTone(s.status)}>{s.status}</Status>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-text-2">
                                {s.mode === 'always' ? 'Always' : 'While on a wall'} · contract{' '}
                                {s.version}
                                {s.warm ? ' · warm standby' : ''}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-text-2">
                                {time(s.run?.updated)}
                            </td>
                            <td className="px-4 py-3 text-text-2 tabular-nums">
                                {s.run?.recoveries ?? 0}
                            </td>
                            <td className="px-4 py-3">
                                <div className="flex justify-end gap-2">
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => setLogs(s.name)}
                                    >
                                        Logs
                                    </Button>
                                    {data.canControl && primary?.commit && (
                                        <>
                                            <Button
                                                size="sm"
                                                variant="outline"
                                                onClick={() =>
                                                    setControl({
                                                        service: s,
                                                        action: s.run?.paused ? 'resume' : 'pause'
                                                    })
                                                }
                                            >
                                                {s.run?.paused ? (
                                                    <PlayIcon aria-hidden />
                                                ) : (
                                                    <PauseIcon aria-hidden />
                                                )}
                                                {s.run?.paused ? 'Resume' : 'Pause'}
                                            </Button>
                                            {!s.run?.paused && (
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() =>
                                                        setControl({
                                                            service: s,
                                                            action: 'restart'
                                                        })
                                                    }
                                                >
                                                    <ArrowCounterClockwiseIcon aria-hidden />
                                                    Restart
                                                </Button>
                                            )}
                                        </>
                                    )}
                                </div>
                            </td>
                        </tr>
                        {open.includes(s.name) && (
                            <tr>
                                <td colSpan={6} className="px-4 pt-0 pb-3 pl-10">
                                    <ServiceDetails service={s} />
                                </td>
                            </tr>
                        )}
                    </Fragment>
                ))}
            </Table>
            <ConfirmDialog
                open={!!control}
                onOpenChange={(open) => !open && !run.isPending && setControl(undefined)}
                title={
                    control &&
                    (control.action === 'pause'
                        ? 'Pause ' + control.service.name + '?'
                        : control.action === 'resume'
                          ? 'Resume ' + control.service.name + '?'
                          : 'Restart ' + control.service.name + '?')
                }
                description={
                    control?.action === 'pause'
                        ? 'It stops for every wall and stays paused after the next release. Walls keep its last data. Other projects using its feeds are unaffected.'
                        : control?.action === 'resume'
                          ? 'It starts again from its checkpoint' +
                            (checkpoint ? ' of ' + time(checkpoint) : '') +
                            '.'
                          : 'It starts again from its last compatible checkpoint' +
                            (checkpoint ? ' of ' + time(checkpoint) : '') +
                            '. Walls keep its last data meanwhile.'
                }
                confirmLabel={
                    control?.action === 'pause'
                        ? 'Pause'
                        : control?.action === 'resume'
                          ? 'Resume'
                          : 'Restart'
                }
                pending={run.isPending}
                danger={control?.action === 'pause'}
                onConfirm={() => control && run.mutate(control)}
            />
            <Logs
                events={data.events}
                name={logs}
                path={logs && 'server/services/' + logs + '.ts'}
                onClose={() => setLogs(undefined)}
            />
        </>
    );
}

type TaskControl = { run: Run; action: 'cancel' | 'restart' };

function taskState(r: Run) {
    if (r.status === 'cancelled') return <Status tone="warn">Cancelled</Status>;
    if (r.active)
        return <Status tone="ok">Running{r.progress ? ' · ' + r.progress + '%' : ''}</Status>;
    if (r.error) return <Status tone="err">Retry due {short(r.due)}</Status>;
    return <Status>Next {short(r.due)}</Status>;
}

function Tasks({
    data,
    runs,
    id,
    source,
    names,
    branchName,
    refresh
}: {
    data: Report;
    runs: Run[];
    id: string;
    source: string;
    names?: string[];
    branchName: string;
    refresh: () => void;
}) {
    const [editing, setEditing] = useState(false);
    const [control, setControl] = useState<TaskControl>();
    const [logs, setLogs] = useState<string>();
    const act = useMutation({
        mutationFn: ({ run, action }: TaskControl) =>
            workspace(id, 'runtime/tasks', 'POST', {
                run: run.id,
                controlVersion: run.controlVersion,
                action
            }),
        onSuccess: (_, { action }) => {
            toast.success(action === 'cancel' ? 'Schedule cancelled' : 'Task restarted');
            setControl(undefined);
        },
        onError: (e) => toast.error(e.message),
        onSettled: refresh
    });
    const taskName = (r: Run) => r.id.slice(r.id.indexOf(':task:') + 6);
    return (
        <div className="flex flex-col gap-6">
            <SectionHead
                title={'Schedules from ' + branchName}
                aside={
                    names &&
                    !editing && (
                        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                            Edit schedules
                        </Button>
                    )
                }
            />
            {editing && names && (
                <TaskSchedules project={source} tasks={names} close={() => setEditing(false)} />
            )}
            {!runs.length ? (
                <EmptyState
                    icon={TerminalWindowIcon}
                    title="No tasks have run"
                    body="A task runs from the published release once it has a schedule."
                />
            ) : (
                <Table head={['Name', 'Release', 'State', 'Last run', 'Last failure', '']}>
                    {runs.map((r) => (
                        <tr key={r.id}>
                            <td className="px-4 py-3 font-mono">{taskName(r)}</td>
                            <td className="px-4 py-3 font-mono text-text-2" title={r.id}>
                                {r.id.slice(0, 8)}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">{taskState(r)}</td>
                            <td className="px-4 py-3 whitespace-nowrap text-text-2">
                                {time(r.updated)}
                                {r.durationMs !== null && ' · ' + r.durationMs + ' ms'}
                            </td>
                            <td className="max-w-72 px-4 py-3 text-text-2">
                                {r.lastFailure ? (
                                    <span className="line-clamp-2" title={r.lastFailure}>
                                        {r.lastFailure} · {time(r.failedAt)} ({r.failures} in all)
                                    </span>
                                ) : (
                                    '—'
                                )}
                            </td>
                            <td className="px-4 py-3">
                                <div className="flex justify-end gap-2">
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => setLogs(taskName(r))}
                                    >
                                        Logs
                                    </Button>
                                    {data.canControl && r.controlVersion && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() =>
                                                setControl({
                                                    run: r,
                                                    action:
                                                        r.status === 'cancelled'
                                                            ? 'restart'
                                                            : 'cancel'
                                                })
                                            }
                                        >
                                            {r.status === 'cancelled'
                                                ? 'Restart'
                                                : 'Cancel schedule'}
                                        </Button>
                                    )}
                                </div>
                            </td>
                        </tr>
                    ))}
                </Table>
            )}
            <ConfirmDialog
                open={!!control}
                onOpenChange={(open) => !open && !act.isPending && setControl(undefined)}
                title={
                    control &&
                    (control.action === 'cancel'
                        ? 'Cancel the schedule of ' + taskName(control.run) + '?'
                        : 'Restart ' + taskName(control.run) + '?')
                }
                description={
                    control?.action === 'cancel'
                        ? 'Its checkpoint is discarded and it stops until you restart it. Records it saved are kept.'
                        : 'It starts from the beginning at its next time.'
                }
                confirmLabel={control?.action === 'cancel' ? 'Cancel schedule' : 'Restart'}
                pending={act.isPending}
                danger={control?.action === 'cancel'}
                onConfirm={() => control && act.mutate(control)}
            />
            <Logs
                events={data.events}
                name={logs}
                path={logs && 'server/tasks/' + logs + '.ts'}
                onClose={() => setLogs(undefined)}
            />
        </div>
    );
}

/** The guest console as a drawer: output of one service or task, or of all server code. */
function Logs({
    events,
    name,
    path,
    onClose
}: {
    events: Event[];
    name?: string;
    path?: string;
    onClose: () => void;
}) {
    const [all, setAll] = useState(false);
    const shown = all || !path ? events : events.filter((e) => e.path === path);
    const text = shown
        .map(
            (e) =>
                time(e.at) +
                ' ' +
                e.path +
                '\n' +
                e.logs.join('\n') +
                (e.exception ? '\n' + (e.location ?? '') + ' ' + e.exception : '')
        )
        .join('\n\n');
    return (
        <Sheet open={!!name} onOpenChange={(open) => !open && onClose()}>
            <SheetContent size="lg">
                <SheetHeader>
                    <SheetTitle>
                        Logs · <span className="font-mono">{name}</span>
                    </SheetTitle>
                </SheetHeader>
                <SheetBody className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <SegmentedControl
                            aria-label="Output shown"
                            value={[all ? 'all' : 'one']}
                            onValueChange={([v]) => v && setAll(v === 'all')}
                        >
                            <SegmentedControlItem value="one">This one</SegmentedControlItem>
                            <SegmentedControlItem value="all">All server code</SegmentedControlItem>
                        </SegmentedControl>
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={!shown.length}
                            onClick={() =>
                                void navigator.clipboard
                                    .writeText(text)
                                    .then(() => toast.success('Logs copied'))
                            }
                        >
                            <CopyIcon aria-hidden />
                            Copy
                        </Button>
                    </div>
                    <p className="text-text-2">Kept for an hour. Don’t log personal data.</p>
                    {!shown.length ? (
                        <p className="text-text-2">No output in the last hour.</p>
                    ) : (
                        <div className="divide-y divide-line rounded-box border border-line bg-raised font-mono text-sm">
                            {shown.map((e, i) => (
                                <div key={e.at + '-' + i} className="px-3 py-2">
                                    <div className="text-text-3">
                                        {time(e.at)} · {e.path} · {e.target} ·{' '}
                                        {e.artifact.slice(0, 12)}
                                    </div>
                                    <pre className="break-all whitespace-pre-wrap">
                                        {e.logs.join('\n')}
                                    </pre>
                                    {e.exception && (
                                        <p className="break-all text-err">
                                            {e.location} {e.exception}
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </SheetBody>
            </SheetContent>
        </Sheet>
    );
}

/** A count while some server of the cluster has not reported: at least this many. */
function Partial({ complete, children }: { complete: boolean; children: number }) {
    if (complete) return children;
    return <span title="A server has not reported, so there may be more">{children}+</span>;
}

function Walls({ data }: { data: Report }) {
    if (!data.walls.length)
        return (
            <EmptyState
                icon={TerminalWindowIcon}
                title="No wall shows this project"
                body="Code that runs while the project is on a wall starts when a wall shows it."
            />
        );
    return (
        <Table head={['Wall', 'Shows', 'Screens', 'Controllers', 'Wall code']}>
            {data.walls.map((w) => {
                const run = data.current.find((r) => r.id === w.commit + ':backend:' + w.id);
                const backend = data.pins.some((p) => p.commit === w.commit && p.backend);
                const earlier = !data.stages.some((s) => s.commit === w.commit);
                return (
                    <tr key={w.id}>
                        <td className="px-4 py-3 font-medium">{w.name || w.id}</td>
                        <td className="px-4 py-3 whitespace-nowrap text-text-2">
                            {w.source === 'signage' ? 'Signage' : 'Gallery'} · release{' '}
                            <span className="font-mono">{w.commit.slice(-8)}</span>
                            {earlier && (
                                <Status tone="warn" className="ml-2">
                                    Earlier release
                                </Status>
                            )}
                        </td>
                        {/* Connected on every server of the cluster (decision 95). */}
                        <td className="px-4 py-3 text-text-2 tabular-nums">
                            <Partial complete={w.complete}>{w.screens}</Partial>
                        </td>
                        <td className="px-4 py-3 text-text-2 tabular-nums">
                            <Partial complete={w.complete}>{w.controllers}</Partial>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                            {!backend ? (
                                <span className="text-text-3">None</span>
                            ) : run?.active ? (
                                <Status tone={run.ready ? 'ok' : 'neutral'}>
                                    {run.ready ? 'Running' : 'Starting'}
                                    {run.pending ? ' · ' + run.pending + ' waiting' : ''}
                                </Status>
                            ) : (
                                <Status tone={run?.updated ? 'err' : 'neutral'}>
                                    {run?.updated ? 'Lease expired' : 'Waiting for worker'}
                                </Status>
                            )}
                        </td>
                    </tr>
                );
            })}
        </Table>
    );
}

function Activity({ data }: { data: Report }) {
    return (
        <div className="flex flex-col gap-10">
            <section>
                <SectionHead title="Activity per minute" />
                <Minutes data={data} />
            </section>
            <section>
                <SectionHead title="Leases" aside={<Count n={data.recent.length} />} />
                <Leases runs={data.recent} />
            </section>
        </div>
    );
}

function Minutes({ data }: { data: Report }) {
    const subjects = [
        ...data.services.map((s) => ({ key: s.name, label: s.name, run: s.run })),
        ...data.walls.map((w) => ({
            key: w.id,
            label: w.name || w.id,
            run: data.current.find((r) => r.id === w.commit + ':backend:' + w.id)
        }))
    ].filter((s) => s.run?.history?.length);
    const [chosen, setChosen] = useState<string>();
    const subject = subjects.find((s) => s.key === chosen) ?? subjects[0];
    if (!subject)
        return (
            <EmptyState
                icon={TerminalWindowIcon}
                title="No activity in the last hour"
                body="Services and wall code report their work here each minute."
            />
        );
    const rows = subject.run?.history ?? [];
    const attempts = rows.reduce((n, r) => n + r.writes, 0);
    const errors = rows.reduce((n, r) => n + r.errors, 0);
    const peak = Math.max(...rows.map((r) => r.peakMs));
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                {subjects.length > 1 && (
                    <SegmentedControl
                        aria-label="Subject"
                        value={[subject.key]}
                        onValueChange={([v]) => v && setChosen(v)}
                    >
                        {subjects.map((s) => (
                            <SegmentedControlItem key={s.key} value={s.key}>
                                {s.label}
                            </SegmentedControlItem>
                        ))}
                    </SegmentedControl>
                )}
                <p className="text-text-2">
                    Last hour: {attempts} attempts, {errors} errors, {peak} ms peak
                </p>
            </div>
            <div className="max-h-96 overflow-auto rounded-box border border-line">
                <table className="w-full text-right tabular-nums">
                    <thead className="sticky top-0 border-b border-line bg-panel text-text-2">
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
                                <th key={h} className="px-4 py-2.5 font-medium whitespace-nowrap">
                                    {h}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                        {[...rows].reverse().map((r) => (
                            <tr key={r.at}>
                                <td className="px-4 py-2">{short(r.at)}</td>
                                <td className="px-4 py-2">{r.generation}</td>
                                <td className="px-4 py-2">{r.writes}</td>
                                <td className={'px-4 py-2' + (r.errors ? ' text-err' : '')}>
                                    {r.errors}
                                </td>
                                <td className="px-4 py-2">
                                    {r.writes ? (r.totalMs / r.writes).toFixed(1) : '—'}
                                </td>
                                <td className="px-4 py-2">{r.peakMs}</td>
                                <td className="px-4 py-2">{r.backlog}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

type PinnedFiles = {
    source: string;
    files: { path: string; size: number; preview: boolean }[];
    text: string | null;
};

function Files({ data, id, initial }: { data: Report; id: string; initial: string | null }) {
    const releases = [
        ...data.stages
            .filter((s) => s.commit && data.pins.some((p) => p.commit === s.commit))
            .map((s) => ({ value: s.commit!, label: s.name + ' release' })),
        ...data.walls
            .filter(
                (w) =>
                    !data.stages.some((s) => s.commit === w.commit) &&
                    data.pins.some((p) => p.commit === w.commit)
            )
            .map((w) => ({ value: w.commit, label: 'Earlier release on ' + (w.name || w.id) }))
    ].filter((r, i, all) => all.findIndex((o) => o.value === r.value) === i);
    if (initial && !releases.some((r) => r.value === initial))
        releases.unshift({ value: initial, label: 'Release ' + initial.slice(-8) });
    const [commit, setCommit] = useState(initial ?? releases[0]?.value);
    const [path, setPath] = useState('');
    const files = useQuery({
        queryKey: ['pinned-source', id, commit, path],
        queryFn: () =>
            workspace<PinnedFiles>(
                id,
                'pinned-source?commit=' + commit + (path ? '&path=' + encodeURIComponent(path) : '')
            ),
        enabled: !!commit,
        placeholderData: keepPreviousData,
        retry: false
    });
    const pin = data.pins.find((p) => p.commit === commit);
    return (
        <div className="flex flex-col gap-10">
            <section>
                <SectionHead title="Archived source" />
                {!releases.length ? (
                    <p className="text-text-2">
                        No release with server code yet. Publish a version to archive its source.
                    </p>
                ) : (
                    <div className="flex flex-col gap-4">
                        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                            <Select
                                items={releases}
                                value={commit}
                                onValueChange={(v) => {
                                    setCommit(String(v));
                                    setPath('');
                                }}
                            >
                                <SelectTrigger className="w-72 max-w-full" aria-label="Release">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {releases.map((r) => (
                                        <SelectItem key={r.value} value={r.value}>
                                            {r.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {pin && (
                                <p className="text-text-2">
                                    Git <span className="font-mono">{pin.source.slice(0, 10)}</span>{' '}
                                    · build{' '}
                                    <span className="font-mono">{pin.artifact.slice(0, 10)}</span> ·
                                    settings {pin.settings ?? '—'}
                                </p>
                            )}
                        </div>
                        {files.isError ? (
                            <ErrorNotice
                                title="Couldn't read the archived source"
                                body={files.error.message}
                                onRetry={() => void files.refetch()}
                            />
                        ) : !files.data ? (
                            <SkeletonRows rows={4} />
                        ) : (
                            <div className="grid grid-cols-[minmax(12rem,18rem)_1fr] gap-4 max-md:grid-cols-1">
                                <ul className="max-h-[28rem] overflow-auto rounded-box border border-line py-1">
                                    {files.data.files.map((f) => (
                                        <li key={f.path}>
                                            <button
                                                type="button"
                                                disabled={!f.preview}
                                                aria-current={f.path === path || undefined}
                                                onClick={() => setPath(f.path)}
                                                className="w-full truncate px-3 py-1.5 text-left font-mono text-sm hover:bg-raised disabled:cursor-not-allowed disabled:text-text-3 aria-current:bg-raised aria-current:text-accent-text"
                                                title={
                                                    f.preview
                                                        ? f.path
                                                        : f.path + ' is too large to show'
                                                }
                                            >
                                                {f.path}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                                {files.data.text !== null ? (
                                    <pre className="max-h-[28rem] min-w-0 overflow-auto rounded-box border border-line bg-raised p-4 font-mono text-sm">
                                        {files.data.text}
                                    </pre>
                                ) : (
                                    <p className="text-text-2">
                                        Choose a file to read it. Large files are too big to show.
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </section>
            {data.media && (
                <section>
                    <SectionHead
                        title="Uploads not yet indexed"
                        aside={
                            <Link
                                to="/quarry/projects/$projectId/media"
                                params={{ projectId: id }}
                                className="text-accent-text underline-offset-2 hover:underline"
                            >
                                Open Media
                            </Link>
                        }
                    />
                    <p className="text-text-2">
                        {data.media.processing} processing · {data.media.queued} queued ·{' '}
                        {data.media.indexing} indexing · {data.media.retry} waiting to try again ·{' '}
                        {data.media.failed} failed
                    </p>
                </section>
            )}
        </div>
    );
}
