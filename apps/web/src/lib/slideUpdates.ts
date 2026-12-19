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
        // An offline add followed by a rename must retain the explicit creation intent.
        const additions = new Set(
            this.pending?.commitId === update.commitId ? this.pending.createSlideIds : []
        );
        if (update.createSlideId) additions.add(update.createSlideId);
        const createSlideIds = update.slides.map((s) => s.id).filter((id) => additions.has(id));
        const pending =
            this.pending?.commitId === update.commitId ? this.pending.intent : undefined;
        const message = {
            ...update,
            ...(pending && update.intent
                ? {
                      intent: {
                          names: [...new Set([...pending.names, ...update.intent.names])],
                          order: pending.order || update.intent.order,
                          ...(pending.bindings || update.intent.bindings
                              ? {
                                    bindings: [
                                        ...(pending.bindings ?? []),
                                        ...(update.intent.bindings ?? [])
                                    ].filter((b) => update.slides.some((s) => s.id === b.id))
                                }
                              : {})
                      }
                  }
                : {}),
            createSlideIds,
            requestId: crypto.randomUUID()
        };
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
