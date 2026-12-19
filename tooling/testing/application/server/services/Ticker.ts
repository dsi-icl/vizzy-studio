import type { ServiceEvent } from '@dsi-icl/vizzy-sdk';

// Counts its own runs and keeps the latest message from the ticker feed.
export default (state: { count?: number }, event: ServiceEvent) => {
    const count = (state.count ?? 0) + 1;
    const ticker = event.feeds.ticker?.messages[0]?.data ?? null;
    return { count, public: { count, ticker } };
};
