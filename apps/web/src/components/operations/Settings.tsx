import { FloppyDiskIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { Status } from '@repo/ui/components/status';
import { Switch } from '@repo/ui/components/switch';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { EmptyList } from '~/components/library/AdminFeedback';
import { useAdminRows } from '~/components/ResourceTable';
import { $adminSendSmtpTest, $adminSetConfig } from '~/server/admin.fns';
import { adminConfigQueryOptions } from '~/server/admin.queries';

const GROUPS = {
    platform: {
        title: 'Platform',
        description: 'Execution limits for programmable projects on each worker.',
        prefix: 'execution.'
    },
    mail: {
        title: 'Mail',
        description: 'The mail server Vizzy uses to send sign-in codes and notices.',
        prefix: 'smtp.'
    }
} as const;

function stringifyValue(value: unknown, type: string): string {
    if (value === null || value === undefined) return '';
    if (type === 'boolean') return value ? 'true' : 'false';
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** A07: one settings group with search, a set or not-set filter and Save per setting. */
export function SettingsGroup({ group }: { group: keyof typeof GROUPS }) {
    const { title, description, prefix } = GROUPS[group];
    const queryClient = useQueryClient();
    const { data } = useSuspenseQuery(adminConfigQueryOptions());
    const fields = data.filter((f) => f.key.startsWith(prefix));
    const [values, setValues] = useState<Record<string, string>>({});
    const save = useMutation({
        mutationFn: ({ key, value }: { key: string; value: string }) =>
            $adminSetConfig({ data: { key, value } }),
        onSuccess: async (_, saved) => {
            await queryClient.invalidateQueries({ queryKey: ['admin', 'config'] });
            setValues((current) => {
                if (current[saved.key] !== saved.value) return current;
                const next = { ...current };
                delete next[saved.key];
                return next;
            });
            toast.success('Setting saved');
        },
        onError: (e: Error) => toast.error(e.message || 'Could not save the setting')
    });
    const { rows, toolbar, reset } = useAdminRows(
        fields,
        `Search ${title.toLowerCase()} settings`,
        (f) => [f.label, f.key, f.help].join(' '),
        [
            {
                title: 'Set or not',
                all: 'Set or not',
                options: ['Set', 'Not set'],
                key: (f) => (f.isSet ? 'Set' : 'Not set')
            }
        ]
    );
    return (
        <>
            <PageHead title={title} description={description} />
            {toolbar}
            {rows.length ? (
                <ul className="flex max-w-240 flex-col divide-y divide-line border-y border-line">
                    {rows.map((field) => {
                        const id = 'setting-' + field.key.replace('.', '-');
                        const current =
                            values[field.key] ?? stringifyValue(field.value, field.type);
                        const changed = field.key in values;
                        const update = (value: string) =>
                            setValues((prev) => ({ ...prev, [field.key]: value }));
                        return (
                            <li
                                key={field.key}
                                className="grid grid-cols-[minmax(0,1fr)_minmax(0,320px)_auto] items-center gap-x-6 gap-y-2 py-3 max-md:grid-cols-1"
                            >
                                <div className="flex min-w-0 flex-col">
                                    <label htmlFor={id} className="font-medium">
                                        {field.label}
                                    </label>
                                    {field.help ? (
                                        <span className="text-text-2">{field.help}</span>
                                    ) : null}
                                    <span className="flex flex-wrap gap-x-3 text-text-2">
                                        <span className="font-mono">{field.key}</span>
                                        {field.isSet ? (
                                            <Status>Set</Status>
                                        ) : (
                                            <Status tone="warn">Not set</Status>
                                        )}
                                    </span>
                                </div>
                                {field.type === 'boolean' ? (
                                    <Switch
                                        id={id}
                                        checked={current === 'true'}
                                        onCheckedChange={(checked) =>
                                            update(checked ? 'true' : 'false')
                                        }
                                    />
                                ) : (
                                    <Input
                                        id={id}
                                        type={
                                            field.type === 'secret'
                                                ? 'password'
                                                : field.type === 'number'
                                                  ? 'number'
                                                  : 'text'
                                        }
                                        autoComplete="off"
                                        value={current}
                                        placeholder={field.placeholder ?? ''}
                                        onChange={(e) => update(e.target.value)}
                                        className={
                                            field.type === 'number' ? 'font-mono' : undefined
                                        }
                                    />
                                )}
                                <Button
                                    variant={changed ? 'default' : 'outline'}
                                    onClick={() => save.mutate({ key: field.key, value: current })}
                                    disabled={save.isPending}
                                >
                                    <FloppyDiskIcon />
                                    Save
                                </Button>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <EmptyList title="No settings match" reset={reset}>
                    Clear the search to see every setting.
                </EmptyList>
            )}
            {group === 'mail' ? <MailTest /> : null}
        </>
    );
}

function MailTest() {
    const [to, setTo] = useState('');
    const test = useMutation({
        mutationFn: () => $adminSendSmtpTest({ data: { to } }),
        onSuccess: () => toast.success(`Test message sent to ${to}`),
        onError: (e: Error) => toast.error(e.message || 'The test message was not sent')
    });
    return (
        <section aria-labelledby="h-mail-test" className="max-w-240">
            <SectionHead id="h-mail-test" title="Send a test message" />
            <form
                className="flex flex-wrap items-center gap-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    if (to) test.mutate();
                }}
            >
                <Input
                    type="email"
                    aria-label="Recipient"
                    placeholder="recipient@example.com"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    className="w-80"
                />
                <Button type="submit" variant="outline" disabled={!to || test.isPending}>
                    <PaperPlaneTiltIcon />
                    Send test message
                </Button>
            </form>
        </section>
    );
}
