import { Button } from '@repo/ui/components/button';
import {
    Popover,
    PopoverTrigger,
    PopoverContent,
    PopoverHeader,
    PopoverTitle,
    PopoverDescription
} from '@repo/ui/components/popover';
import { useQuery } from '@tanstack/react-query';
import { useState, useEffect } from 'react';

import { workspace } from '~/lib/workspaceClient';
type Status = {
    canControl: boolean;
    canManageInputs: boolean;
    automatic?: boolean;
    generation?: string;
    mode: 'off' | 'live' | 'sandbox' | 'replay';
    error?: string;
    waitingFor?: string[];
    delegated?: string[];
    active?: string;
    requested?: string;
    rejected?: string;
    updated?: string;
};
export function usePreviewRuntime(id: string, enabled: boolean) {
    const { data, refetch, isError } = useQuery({
        queryKey: ['preview-runtime', id],
        queryFn: () => workspace<Status>(id, 'preview-runtime'),
        enabled,
        refetchInterval: (q) => (q.state.data?.generation ? 2500 : 12000)
    });
    const [mine, own] = useState('');
    useEffect(() => {
        if (!mine || mine !== data?.generation) return;
        const timer = setInterval(() => {
            void workspace(id, 'preview-runtime', 'POST', {
                action: 'renew',
                generation: mine
            }).catch(() => void refetch());
        }, 12000);
        return () => clearInterval(timer);
    }, [id, mine, data?.generation, refetch]);
    async function change(action: string, samples?: unknown) {
        await workspace(id, 'preview-runtime', 'POST', {
            action,
            generation: data?.generation,
            samples
        });
        const next = await refetch();
        own(next.data?.generation ?? '');
    }
    return { data, failed: isError, refetch, change, mine: !!mine && data?.generation === mine };
}
export function PreviewRuntime({
    runtime,
    services,
    disabled
}: {
    runtime: ReturnType<typeof usePreviewRuntime>;
    disabled: boolean;
    services: string[];
}) {
    const { data, change, mine } = runtime;
    const [open, setOpen] = useState(false);
    const [samplesOpen, setSamplesOpen] = useState(false);
    const [mode, select] = useState('replay');
    const [sample, edit] = useState('');
    const [error, report] = useState('');
    const [busy, setBusy] = useState(false);
    async function run(action: string) {
        setBusy(true);
        report('');
        try {
            await change(
                action,
                action === 'replay'
                    ? JSON.parse(samplesOpen && sample.trim() ? sample : '{}')
                    : undefined
            );
            if (action !== 'reset') setOpen(false);
        } catch (e) {
            report(
                e instanceof SyntaxError
                    ? 'Check the JSON in your sample data.'
                    : (e as Error).message
            );
        } finally {
            setBusy(false);
        }
    }
    const running = !!data?.generation;
    const choices = {
        replay: [
            'Test without external data',
            'Try actions like voting. You can also supply sample data below.'
        ],
        live: [
            'Read results from published services',
            'Use the latest results from matching published services instead of running your draft services.'
        ],
        sandbox: [
            'Use live data sources',
            'Run your draft with the external feeds approved for this project. Other editors can see the results.'
        ]
    };
    const options = (['replay', 'live', 'sandbox'] as const).filter((key) =>
        key === 'live' ? services.length > 0 : key !== 'sandbox' || data?.canManageInputs
    );
    const selected = options.find((key) => key === mode) ?? 'replay';
    const title = !running
        ? 'Test server code'
        : data.error
          ? 'Server test failed'
          : data.waitingFor?.length
            ? 'Waiting for data'
            : data.active !== data.requested
              ? 'Starting server test…'
              : 'Server test running';
    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) void runtime.refetch();
            }}
        >
            <PopoverTrigger className="cursor-pointer rounded border bg-background px-2 py-1.5 text-xs">
                {title}
            </PopoverTrigger>
            <PopoverContent
                align="end"
                className="max-h-[min(80dvh,var(--available-height))] w-100 max-w-[92vw] overflow-y-auto break-words"
            >
                <PopoverHeader>
                    <PopoverTitle>{running ? title : 'Test your server code'}</PopoverTitle>
                    <PopoverDescription>
                        {running
                            ? 'This test is shared by everyone previewing this branch.'
                            : 'Run your draft server code so buttons and other interactions work in the preview. Everyone previewing this branch shares the test.'}{' '}
                        Changes stay separate from the published presentation.
                    </PopoverDescription>
                </PopoverHeader>
                {!data ? (
                    <p role="status">
                        {runtime.failed
                            ? 'Could not check the server test. Reopen this menu to retry.'
                            : 'Checking for a running test…'}
                    </p>
                ) : running ? (
                    <>
                        <p>
                            {data.automatic ? (
                                'The live wall started this test automatically without external data.'
                            ) : (
                                <>
                                    {data.mode === 'live'
                                        ? 'Reading published service results.'
                                        : data.mode === 'sandbox'
                                          ? 'Using approved live data sources.'
                                          : 'Running without live data sources.'}{' '}
                                    {mine
                                        ? 'Keep this tab open to continue testing.'
                                        : 'Another tab is keeping this test running.'}
                                </>
                            )}{' '}
                            Each live wall has its own test state.
                        </p>
                        {!!data.waitingFor?.length && (
                            <p>
                                Waiting for matching published services (
                                {data.waitingFor.join(', ')}). To test without them, stop this test
                                and choose “Test without external data”.
                            </p>
                        )}
                        {data.error && (
                            <p role="alert">
                                {data.error}{' '}
                                {data.active ? 'The last working version is still running.' : ''}
                            </p>
                        )}
                        {!!data.delegated?.length && (
                            <details>
                                <summary>Technical details</summary>Running on other workers ·{' '}
                                {data.delegated.join(', ')}
                            </details>
                        )}
                        {data.canControl && (
                            <>
                                <p className="text-xs text-muted-foreground">
                                    Reset clears test data for everyone. Stopping ends the shared
                                    test.{data.automatic && ' A live wall can start it again.'}
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    {(data.mode !== 'sandbox' || data.canManageInputs) && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            disabled={busy}
                                            onClick={() => void run('reset')}
                                        >
                                            Reset test data
                                        </Button>
                                    )}
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => void run('stop')}
                                    >
                                        Stop server test
                                    </Button>
                                </div>
                            </>
                        )}
                    </>
                ) : (
                    data.canControl && (
                        <>
                            {options.length > 1 && (
                                <fieldset className="space-y-2">
                                    <legend className="font-medium">
                                        What data should the test use?
                                    </legend>
                                    {options.map((key) => (
                                        <label
                                            key={key}
                                            className="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 has-checked:border-primary has-checked:bg-muted/50"
                                        >
                                            <input
                                                type="radio"
                                                className="mt-1"
                                                name="server-test-data"
                                                aria-label={choices[key][0]}
                                                checked={selected === key}
                                                onChange={() => {
                                                    select(key);
                                                    report('');
                                                }}
                                            />
                                            <span>
                                                <span className="block font-medium">
                                                    {choices[key][0]}
                                                </span>
                                                <span className="text-xs text-muted-foreground">
                                                    {choices[key][1]}
                                                    {key === 'live' &&
                                                        ' Services include ' +
                                                            services.join(', ') +
                                                            '.'}
                                                </span>
                                            </span>
                                        </label>
                                    ))}
                                </fieldset>
                            )}
                            {selected === 'replay' && (
                                <details
                                    open={samplesOpen}
                                    onToggle={(e) => setSamplesOpen(e.currentTarget.open)}
                                >
                                    <summary className="cursor-pointer font-medium">
                                        Use sample data (optional)
                                    </summary>
                                    <p className="my-2 text-xs text-muted-foreground">
                                        Close this section or leave it empty to test without
                                        external data. To simulate a feed, replace price with your
                                        feed name.
                                    </p>
                                    <textarea
                                        aria-label="Sample data (JSON)"
                                        className="w-full rounded border bg-background p-2 font-mono text-xs"
                                        rows={4}
                                        placeholder={
                                            '{"price":{"updated":1,"messages":[{"sequence":1,"data":42}]}}'
                                        }
                                        value={sample}
                                        onChange={(e) => edit(e.target.value)}
                                    />
                                </details>
                            )}
                            {disabled && (
                                <p role="status">
                                    Save your changes and wait for a working preview before
                                    starting.
                                </p>
                            )}
                            <Button
                                size="sm"
                                disabled={disabled || busy}
                                onClick={() => void run(selected)}
                            >
                                {busy ? 'Starting…' : 'Start server test'}
                            </Button>
                        </>
                    )
                )}
                {data && !data.canControl && (
                    <p>
                        You are acting as someone else, so you cannot {running ? 'manage' : 'start'}{' '}
                        this test.
                    </p>
                )}
                {error && (
                    <p role="alert" className="text-destructive">
                        {error}
                    </p>
                )}
            </PopoverContent>
        </Popover>
    );
}
