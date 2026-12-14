import type { BackendEvent } from '@vizzy/sdk';

export default function backend(_previous: unknown, event: BackendEvent) {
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
            count: latest?.transactions.length ?? 0,
            latest: latest?.transactions[0]?.hash ?? null
        }
    };
}
