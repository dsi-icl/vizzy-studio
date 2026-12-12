/** A manual checkpoint is valid only until the next local edit or scope switch. */
export class SaveTracker {
    private pending?: { id: string; timer: ReturnType<typeof setTimeout> };
    constructor(private readonly timeoutMs = 15000) {}

    cancel() {
        if (this.pending) clearTimeout(this.pending.timer);
        this.pending = undefined;
    }

    start(send: (id: string) => boolean, fail: (reason: string) => void) {
        this.cancel();
        const id = crypto.randomUUID();
        const timer = setTimeout(() => {
            if (this.accept(id)) fail('Save confirmation timed out');
        }, this.timeoutMs);
        this.pending = { id, timer };
        if (!send(id) && this.accept(id)) fail('Save could not be sent');
    }

    accept(id?: string) {
        if (!id || id !== this.pending?.id) return false;
        this.cancel();
        return true;
    }
}
