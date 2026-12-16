import { Button } from '@repo/ui/components/button';
import { useQuery } from '@tanstack/react-query';
import { useState, useEffect, useRef } from 'react';

import { workspace } from '~/lib/workspaceClient';
type Status = {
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
    const { data, refetch } = useQuery({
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
    return { data, refetch, change, mine: !!mine && data?.generation === mine };
}
export function PreviewRuntime({
    runtime,
    disabled
}: {
    runtime: ReturnType<typeof usePreviewRuntime>;
    disabled: boolean;
}) {
    const { data, change, mine } = runtime;
    const menu = useRef<HTMLDetailsElement>(null);
    const [mode, select] = useState('live');
    const [sample, edit] = useState('{}');
    const [error, report] = useState('');
    const [busy, setBusy] = useState(false);
    async function run(action: string) {
        setBusy(true);
        report('');
        try {
            await change(action, action === 'replay' ? JSON.parse(sample) : undefined);
            if (menu.current && action !== 'reset') menu.current.open = false;
        } catch (e) {
            report((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    const running = !!data?.generation;
    return (
        <details ref={menu} className="relative">
            <summary className="cursor-pointer rounded border bg-background px-2 py-1.5 text-xs">
                {running
                    ? data?.error
                        ? 'Backend needs attention'
                        : data?.waitingFor?.length
                          ? 'Waiting for published services'
                          : data?.active === data?.requested
                            ? data.automatic
                                ? 'Backend running · live wall'
                                : 'Backend running · ' + data?.mode
                            : 'Starting backend…'
                    : 'Preview backend'}
            </summary>
            <section
                aria-label="Preview backend"
                className="absolute right-0 z-50 mt-2 w-80 max-w-[85vw] space-y-3 rounded-lg border bg-background p-4 shadow-lg"
            >
                <strong>Shared branch preview</strong>
                {running ? (
                    <>
                        <p>
                            {data.automatic
                                ? 'Runs automatically while a wall is live. No external inputs.'
                                : mine
                                  ? 'Keep this tab open to run the preview.'
                                  : 'Another tab started this preview.'}{' '}
                            Each live wall has separate test state.
                        </p>
                        {!!data?.delegated?.length && (
                            <p>Running on other workers · {data.delegated.join(', ')}</p>
                        )}
                        {!!data?.waitingFor?.length && (
                            <p>
                                Waiting for compatible published services ·{' '}
                                {data.waitingFor.join(', ')}
                            </p>
                        )}
                        {data?.error && (
                            <p role="alert">
                                {data.error} {data.active ? 'Previous version retained.' : ''}
                            </p>
                        )}
                        <div className="flex gap-2">
                            <Button
                                size="xs"
                                variant="outline"
                                disabled={busy}
                                onClick={() => void run('reset')}
                            >
                                Reset test state
                            </Button>
                            <Button
                                size="xs"
                                variant="outline"
                                disabled={busy}
                                onClick={() => void run('stop')}
                            >
                                Stop preview
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        <select
                            className="w-full rounded border bg-background p-2"
                            aria-label="Preview input"
                            value={mode}
                            onChange={(e) => select(e.target.value)}
                        >
                            <option value="live">Published service data</option>
                            <option value="sandbox">Approved inputs · Admin</option>
                            <option value="replay">Recorded inputs</option>
                        </select>
                        <p>
                            {mode === 'live'
                                ? 'Read public state from compatible running services. No raw inputs.'
                                : mode === 'sandbox'
                                  ? 'Run draft services with approved project inputs. Editors can see the results.'
                                  : 'Run draft services with fixed input snapshots. Use an empty object for no inputs.'}
                        </p>
                        {mode === 'replay' && (
                            <textarea
                                aria-label="Recorded input snapshots"
                                className="w-full rounded border p-2 font-mono"
                                rows={4}
                                value={sample}
                                onChange={(e) => edit(e.target.value)}
                            />
                        )}
                        <p>Test writes stay in this preview. Scheduled tasks stay off.</p>
                        <Button
                            size="xs"
                            disabled={disabled || busy}
                            onClick={() => void run(mode)}
                        >
                            Start preview backend
                        </Button>
                    </>
                )}
                {error && (
                    <p role="alert" className="text-destructive">
                        {error}
                    </p>
                )}
            </section>
        </details>
    );
}
