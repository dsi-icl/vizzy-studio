import type { BackendEvent } from '@vizzy/sdk';

export default function backend(
    previous: { public?: { paused?: boolean; metric?: string } },
    event: BackendEvent
) {
    let paused = previous.public?.paused ?? false;
    let metric = previous.public?.metric ?? 'outputs';
    for (const command of event.commands) {
        if (!command.entry.startsWith('controller/')) continue;
        if (command.input === 'pause') paused = true;
        if (command.input === 'resume') paused = false;
        if (command.input === 'outputs' || command.input === 'value') metric = command.input;
    }
    if (paused && previous.public) return { public: { ...previous.public, paused, metric } };
    const latest = event.feeds.bitcoin;
    // Each wall sees the same leased feed. Persist one summary per new head across releases.
    const summaries = event.store.collection<{ hash: string; updates: number }>('bitcoin');
    const saved = summaries.get('summary');
    const hash = latest?.transactions[0]?.hash;
    let updates = saved?.value.updates ?? 0;
    if (hash && hash !== saved?.value.hash) {
        updates++;
        summaries.set('summary', { hash, updates }, saved?.version ?? null);
    }
    return {
        public: {
            updates,
            paused,
            metric,
            amounts: latest?.transactions.map((t) => t.satoshis) ?? [],
            updated: latest?.updated ?? 0,
            outputs: latest?.transactions.map((t) => t.outputs) ?? [],
            count: latest?.transactions.length ?? 0,
            latest: latest?.transactions[0]?.hash ?? null
        }
    };
}
