import type { BackendEvent } from '@dsi-icl/vizzy-sdk';

type State = { mode?: string; count?: number };

// Commands set the mode. The Ticker service's counter is forwarded to every wall.
export default (state: State, event: BackendEvent) => {
    let mode = state.mode ?? 'idle';
    for (const { input } of event.commands) {
        const next = (input as { mode?: unknown } | null)?.mode;
        if (typeof next === 'string') mode = next;
    }
    const ticker = event.services?.Ticker as { count?: number } | undefined;
    const count = ticker?.count ?? state.count ?? 0;
    return { mode, count, public: { mode, count } };
};
