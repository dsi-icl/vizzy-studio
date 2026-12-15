import type { BackendEvent } from '@dsi-icl/vizzy-sdk';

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
    const latest = event.feeds.ticker;
    // Each wall sees the same leased feed. Persist one summary per new head across releases.
    const summaries = event.store.collection<{ hash: string; updates: number }>('samples');
    const saved = summaries.get('summary');
    const message = latest?.messages[0]?.data;
    const hash = typeof message === 'string' ? message : undefined;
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
            latest: hash ?? null
        }
    };
}
