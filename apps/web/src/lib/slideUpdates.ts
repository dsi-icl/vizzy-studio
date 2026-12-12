import type { GSMessage } from './types';
type Update = Extract<GSMessage, { type: 'update_slides' }>;

/** Coalesce recovery to the newest list. Never replay a superseded rename. */
export class SlideUpdates {
    private pending?: Update;
    private timer?: ReturnType<typeof setTimeout>;
    constructor(private readonly timeoutMs = 15000) {}

    send(
        update: Update,
        send: (message: Update) => boolean,
        failed: (retry: () => void) => void,
        current: () => boolean
    ) {
        clearTimeout(this.timer);
        const message = { ...update, requestId: crypto.randomUUID() };
        this.pending = message;
        const retry = () => {
            if (this.pending === message && current()) this.send(update, send, failed, current);
        };
        this.failure = () => {
            if (this.pending === message && current()) failed(retry);
        };
        this.timer = setTimeout(this.failure, this.timeoutMs);
        if (!send(message)) this.settle(message.requestId, false);
    }

    private failure?: () => void;
    settle(id: string, success: boolean) {
        if (this.pending?.requestId !== id) return;
        clearTimeout(this.timer);
        if (!success) this.failure?.();
        else {
            this.pending = undefined;
            this.failure = undefined;
        }
    }
}
