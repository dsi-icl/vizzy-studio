import { DatabaseIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Checkbox } from '@repo/ui/components/checkbox';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import {
    Sheet,
    SheetBody,
    SheetContent,
    SheetFooter,
    SheetHeader,
    SheetTitle
} from '@repo/ui/components/sheet';
import { Skeleton } from '@repo/ui/components/skeleton';
import { Switch } from '@repo/ui/components/switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import type { Settings } from '~/lib/workspace';
import { workspace } from '~/lib/workspaceClient';

/**
 * Run page settings (S17): feeds an administrator turns on, service modes and task schedules.
 * Modes and schedules live in the branch's source settings and apply from its next release.
 */
type Inputs = { admin: boolean; inputs: Array<{ name: string; enabled: boolean }> };
type RecordVersion = { version: number; value: Settings };
type Mode = 'off' | 'demand' | 'always';
type ServiceDraft = Record<string, { mode: Mode; version: number; warm: boolean }>;
type TaskDraft = Record<string, { every: string; bound: boolean }>;

const MODES: { value: Mode; label: string }[] = [
    { value: 'off', label: 'Off' },
    { value: 'demand', label: 'While the project is on a wall' },
    { value: 'always', label: 'Always' }
];

function useSettings(project: string) {
    return useQuery({
        queryKey: ['workspace-settings', project],
        queryFn: () => workspace<RecordVersion>(project, 'settings'),
        staleTime: 0
    });
}

function useSaveSettings(project: string, done: () => void) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (body: RecordVersion) => workspace(project, 'settings', 'PUT', body),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['workspace-settings', project] });
            done();
        }
    });
}

/** Read-only feeds approved by operators; an administrator turns each on for this project. */
export function ProjectFeeds({ project }: { project: string }) {
    const queryClient = useQueryClient();
    const feeds = useQuery({
        queryKey: ['workspace-inputs', project],
        queryFn: () => workspace<Inputs>(project, 'inputs')
    });
    const toggle = useMutation({
        mutationFn: (input: { name: string; enabled: boolean }) =>
            workspace<Inputs>(project, 'inputs', 'PUT', input),
        onSuccess: (next) => queryClient.setQueryData(['workspace-inputs', project], next),
        onError: (e) => toast.error(e.message)
    });
    if (feeds.isPending) return <Skeleton className="h-24" />;
    if (feeds.isError)
        return (
            <ErrorNotice
                title="Couldn't read feeds"
                body={feeds.error.message}
                onRetry={() => void feeds.refetch()}
            />
        );
    if (!feeds.data.inputs.length)
        return (
            <EmptyState
                icon={DatabaseIcon}
                title="No feeds"
                body="Operators approve read-only data for projects. None is available yet."
            />
        );
    return (
        <div className="flex flex-col gap-3">
            <p className="text-text-2">
                Read-only data approved by operators. A feed you turn on reaches this project’s
                services at their next run.
            </p>
            <ul className="divide-y divide-line rounded-box border border-line">
                {feeds.data.inputs.map((input) => (
                    <li key={input.name} className="flex items-center gap-3 px-4 py-3">
                        <DatabaseIcon className="size-4.5 shrink-0 text-text-2" aria-hidden />
                        <span className="min-w-0 flex-1 truncate font-mono">{input.name}</span>
                        <Switch
                            aria-label={'Feed ' + input.name}
                            checked={input.enabled}
                            disabled={!feeds.data.admin || toggle.isPending}
                            onCheckedChange={(enabled) =>
                                toggle.mutate({ name: input.name, enabled })
                            }
                        />
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** Service modes in a sheet: off, while on a wall or always; contract version; warm standby. */
export function ServiceModes({
    project,
    services,
    open,
    onOpenChange
}: {
    project: string;
    services: string[];
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent>
                <SheetHeader>
                    <SheetTitle>Service modes</SheetTitle>
                </SheetHeader>
                {open && (
                    <ServiceModesForm
                        project={project}
                        services={services}
                        close={() => onOpenChange(false)}
                    />
                )}
            </SheetContent>
        </Sheet>
    );
}

function ServiceModesForm({
    project,
    services,
    close
}: {
    project: string;
    services: string[];
    close: () => void;
}) {
    const settings = useSettings(project);
    const [draft, setDraft] = useState<ServiceDraft>();
    const save = useSaveSettings(project, () => {
        toast.success('Service modes saved for the next release');
        close();
    });
    if (settings.isPending)
        return (
            <SheetBody>
                <Skeleton className="h-40" />
            </SheetBody>
        );
    if (settings.isError)
        return (
            <SheetBody>
                <ErrorNotice
                    title="Couldn't read settings"
                    body={settings.error.message}
                    onRetry={() => void settings.refetch()}
                />
            </SheetBody>
        );
    const saved = settings.data;
    const current: ServiceDraft =
        draft ??
        Object.fromEntries(
            services.map((n) => {
                const s = saved.value.services?.[n];
                return [n, { mode: s?.mode ?? 'off', version: s?.version ?? 1, warm: !!s?.warm }];
            })
        );
    const set = (name: string, patch: Partial<ServiceDraft[string]>) =>
        setDraft({ ...current, [name]: { ...current[name], ...patch } });
    return (
        <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
                e.preventDefault();
                save.mutate({
                    version: saved.version,
                    value: {
                        ...saved.value,
                        services: Object.fromEntries(
                            services.flatMap((n) => {
                                const { mode, warm, version } = current[n];
                                return mode === 'off' ? [] : [[n, { mode, warm, version }]];
                            })
                        )
                    }
                });
            }}
        >
            <SheetBody className="flex flex-col gap-6">
                <p className="text-text-2">
                    From the next release. Only the published release runs services for every wall.
                    A new contract version starts with empty state; walls on earlier releases keep
                    the version they match.
                </p>
                {!services.length && (
                    <p className="text-text-2">Add a service under server/ in Source first.</p>
                )}
                {services.map((name) => (
                    <fieldset key={name} className="flex flex-col gap-3 border-t border-line pt-4">
                        <legend className="float-left mb-1 font-mono font-medium">{name}</legend>
                        <Field id={'mode-' + name} label="Runs" className="clear-left">
                            <Select
                                items={MODES}
                                value={current[name].mode}
                                onValueChange={(mode) => set(name, { mode: mode as Mode })}
                            >
                                <SelectTrigger id={'mode-' + name} className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {MODES.map((m) => (
                                        <SelectItem key={m.value} value={m.value}>
                                            {m.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </Field>
                        <Field id={'version-' + name} label="Contract version">
                            <Input
                                id={'version-' + name}
                                type="number"
                                min={1}
                                max={65535}
                                required
                                className="w-28"
                                value={current[name].version}
                                onChange={(e) => set(name, { version: Number(e.target.value) })}
                            />
                        </Field>
                        <label className="flex items-start gap-2.5">
                            <Checkbox
                                className="mt-0.5"
                                checked={current[name].warm}
                                onCheckedChange={(warm) => set(name, { warm })}
                            />
                            <span>
                                Warm standby
                                <span className="block text-text-2">
                                    A second gateway keeps its checkpoint, to take over at once.
                                </span>
                            </span>
                        </label>
                    </fieldset>
                ))}
                {save.isError && <ErrorNotice title="Couldn't save" body={save.error.message} />}
            </SheetBody>
            <SheetFooter>
                <Button type="button" variant="outline" onClick={close}>
                    Cancel
                </Button>
                <Button type="submit" disabled={save.isPending || !services.length}>
                    {save.isPending ? 'Saving…' : 'Save'}
                </Button>
            </SheetFooter>
        </form>
    );
}

/** The schedule editor: an interval per task, and whether it keeps running while on a wall. */
export function TaskSchedules({
    project,
    tasks,
    close
}: {
    project: string;
    tasks: string[];
    close: () => void;
}) {
    const settings = useSettings(project);
    const [draft, setDraft] = useState<TaskDraft>();
    const save = useSaveSettings(project, () => {
        toast.success('Schedules saved for the next release');
        close();
    });
    if (settings.isPending) return <Skeleton className="h-40" />;
    if (settings.isError)
        return (
            <ErrorNotice
                title="Couldn't read settings"
                body={settings.error.message}
                onRetry={() => void settings.refetch()}
            />
        );
    const saved = settings.data;
    const current: TaskDraft =
        draft ??
        Object.fromEntries(
            tasks.map((n) => [
                n,
                {
                    every: String(saved.value.schedules[n] ?? ''),
                    bound: !!saved.value.boundTasks?.includes(n)
                }
            ])
        );
    const set = (name: string, patch: Partial<TaskDraft[string]>) =>
        setDraft({ ...current, [name]: { ...current[name], ...patch } });
    const missing = Object.keys(saved.value.schedules).filter((name) => !tasks.includes(name));
    return (
        <form
            className="flex flex-col gap-4 rounded-box border border-line bg-panel p-5 max-md:p-4"
            onSubmit={(e) => {
                e.preventDefault();
                const schedules = Object.fromEntries(
                    tasks.filter((n) => current[n].every).map((n) => [n, Number(current[n].every)])
                );
                save.mutate({
                    version: saved.version,
                    value: {
                        ...saved.value,
                        schedules,
                        boundTasks: Object.keys(schedules).filter((n) => current[n].bound)
                    }
                });
            }}
        >
            <p className="text-text-2">
                From the next release. Give an interval in seconds, or leave it empty to turn a task
                off. Keep shared jobs on the published release; let a task run on every release on a
                wall only if it is safe to run once per version at the same time.
            </p>
            {!tasks.length && (
                <p className="text-text-2">Add a task under server/ in Source first.</p>
            )}
            {tasks.length > 0 && (
                <ul className="divide-y divide-line rounded-box border border-line">
                    {tasks.map((name) => (
                        <li
                            key={name}
                            className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3"
                        >
                            <span className="min-w-40 flex-1 truncate font-mono">{name}</span>
                            <label className="flex items-center gap-2">
                                Every
                                <Input
                                    type="number"
                                    min={60}
                                    max={31536000}
                                    step={1}
                                    placeholder="Off"
                                    className="w-28"
                                    aria-label={'Interval of ' + name + ' in seconds'}
                                    value={current[name].every}
                                    onChange={(e) => set(name, { every: e.target.value })}
                                />
                                seconds
                            </label>
                            <label className="flex items-center gap-2.5">
                                <Checkbox
                                    checked={current[name].bound}
                                    onCheckedChange={(bound) => set(name, { bound })}
                                />
                                Keep running while this release is on a wall
                            </label>
                        </li>
                    ))}
                </ul>
            )}
            {missing.map((name) => (
                <ErrorNotice
                    key={name}
                    tone="warn"
                    title={
                        <>
                            Saving removes the schedule of <span className="font-mono">{name}</span>
                            , which is no longer in the code.
                        </>
                    }
                />
            ))}
            {save.isError && <ErrorNotice title="Couldn't save" body={save.error.message} />}
            <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={close}>
                    Cancel
                </Button>
                <Button type="submit" disabled={save.isPending}>
                    {save.isPending ? 'Saving…' : 'Save schedules'}
                </Button>
            </div>
        </form>
    );
}
