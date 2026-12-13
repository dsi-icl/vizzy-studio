import type { BackendEvent } from '@vizzy/sdk';

export default function backend(_previous: unknown, event: BackendEvent) {
    const latest = event.feeds.bitcoin;
    return {
        public: {
            count: latest?.transactions.length ?? 0,
            latest: latest?.transactions[0]?.hash ?? null
        }
    };
}
