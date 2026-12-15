import { Button } from '@repo/ui/components/button';
import { useState } from 'react';
import { toast } from 'sonner';

import type { Settings } from '~/lib/workspace';
import { workspace } from '~/lib/workspaceClient';

type Inputs = { admin: boolean; inputs: Array<{ name: string; enabled: boolean }> };
type RecordVersion = { version: number; value: Settings };
export function WorkspaceSchedules({
    project,
    services,
    tasks,
    changed
}: {
    project: string;
    services: string[];
    tasks: string[];
    changed: () => void;
}) {
    const [data, setData] = useState<RecordVersion>();
    const [feed, setFeed] = useState<Inputs>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    async function toggle() {
        if (data) {
            setData(undefined);
            setError('');
            return;
        }
        setBusy(true);
        try {
            setData(await workspace<RecordVersion>(project, 'settings'));
            setFeed(undefined);
            setFeed(await workspace<Inputs>(project, 'inputs').catch(() => undefined));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function save(form: HTMLFormElement) {
        if (!data) return;
        const values = new FormData(form);
        const schedules = Object.fromEntries(
            tasks.filter((name) => values.get(name)).map((name) => [name, Number(values.get(name))])
        );
        setBusy(true);
        try {
            await workspace(project, 'settings', 'PUT', {
                version: data.version,
                value: {
                    ...data.value,
                    services: Object.fromEntries(
                        services
                            .filter((n) => values.get('mode:' + n))
                            .map((n) => [
                                n,
                                {
                                    mode: values.get('mode:' + n),
                                    warm: values.has('warm:' + n),
                                    version: Number(values.get('version:' + n))
                                }
                            ])
                    ),
                    schedules,
                    boundTasks: Object.keys(schedules).filter((n) => values.has('bound:' + n))
                }
            });
            changed();
            setData(undefined);
            setError('');
            toast.success('Schedules saved for the next release');
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <div className="space-y-2">
            <Button variant="outline" disabled={busy} aria-expanded={!!data} onClick={toggle}>
                Tasks and feeds
            </Button>
            {data &&
                feed?.inputs.map((input) => (
                    <div key={input.name}>
                        <div className="rounded border p-3 text-sm">
                            <label className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    checked={input.enabled}
                                    disabled={!feed.admin || busy}
                                    onChange={async (e) => {
                                        setBusy(true);
                                        try {
                                            setFeed(
                                                await workspace<Inputs>(project, 'inputs', 'PUT', {
                                                    name: input.name,
                                                    enabled: e.currentTarget.checked
                                                })
                                            );
                                        } catch (e) {
                                            toast.error((e as Error).message);
                                        } finally {
                                            setBusy(false);
                                        }
                                    }}
                                />
                                Project input · {input.name}
                            </label>
                            <p className="mt-1 text-muted-foreground">
                                An administrator can enable this read-only feed for active project
                                backends. Changes apply on the next tick.
                            </p>
                        </div>
                    </div>
                ))}
            {data && (
                <form
                    className="space-y-3 rounded border p-4"
                    onSubmit={(e) => {
                        e.preventDefault();
                        void save(e.currentTarget);
                    }}
                >
                    {services.length > 0 && (
                        <fieldset className="space-y-3">
                            <legend>Persistent services</legend>
                            <p>
                                Only the published default stage supplies service code for all
                                walls. Changing the contract version starts with empty state. Older
                                walls only receive matching versions.
                            </p>
                            {services.map((n) => (
                                <div key={n} className="flex flex-wrap gap-3">
                                    <label>
                                        {n}{' '}
                                        <select
                                            name={'mode:' + n}
                                            defaultValue={data.value.services?.[n]?.mode ?? ''}
                                        >
                                            <option value="">Disabled</option>
                                            <option value="demand">
                                                While project is on a wall
                                            </option>
                                            <option value="always">Always running</option>
                                        </select>
                                    </label>
                                    <label>
                                        Contract version{' '}
                                        <input
                                            className="w-20"
                                            type="number"
                                            min={1}
                                            max={65535}
                                            required
                                            name={'version:' + n}
                                            defaultValue={data.value.services?.[n]?.version ?? 1}
                                        />
                                    </label>
                                    <label>
                                        <input
                                            type="checkbox"
                                            name={'warm:' + n}
                                            defaultChecked={data.value.services?.[n]?.warm}
                                        />{' '}
                                        Warm standby
                                    </label>
                                </div>
                            ))}
                        </fieldset>
                    )}
                    <p>
                        Enter an interval in seconds. Leave it blank to disable a task. Changes
                        apply when you build, pin and publish a new release. Keep shared jobs on the
                        published release only. Opt in only for jobs safe to run once per version
                        concurrently.
                    </p>
                    {!tasks.length && <p>Create a task in the file explorer to schedule it.</p>}
                    {tasks.map((name) => (
                        <div key={name} className="flex flex-wrap gap-3">
                            <label className="flex items-center gap-3">
                                <span className="min-w-36 font-mono">{name}</span>
                                <input
                                    className="rounded border p-2"
                                    name={name}
                                    type="number"
                                    min={60}
                                    max={31536000}
                                    step={1}
                                    placeholder="Disabled"
                                    defaultValue={data.value.schedules[name] ?? ''}
                                />{' '}
                                seconds
                            </label>
                            <label>
                                <input
                                    type="checkbox"
                                    name={'bound:' + name}
                                    defaultChecked={data.value.boundTasks?.includes(name)}
                                />{' '}
                                Keep running while this release is on a wall
                            </label>
                        </div>
                    ))}
                    {Object.keys(data.value.schedules)
                        .filter((name) => !tasks.includes(name))
                        .map((name) => (
                            <p key={name}>Saving removes the schedule for missing task {name}.</p>
                        ))}
                    {error && (
                        <p className="text-destructive" role="alert">
                            {error}
                        </p>
                    )}
                    <Button disabled={busy} type="submit">
                        Save schedules
                    </Button>
                </form>
            )}
        </div>
    );
}
