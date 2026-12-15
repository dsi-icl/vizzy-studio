/** Retain disconnected edits only in the active editor, with one shared budget. */
export class SlideDrafts<T> {
    private parked = new Map<string, { commit: string; slide: string; rows: Map<number, T> }>();
    private active?: { key: string; commit: string; slide: string };
    rows = new Map<number, T>();
    get size() {
        let total = this.rows.size;
        for (const item of this.parked.values()) total += item.rows.size;
        return total;
    }
    switchTo(scope?: { project: string; commit: string; slide: string }) {
        if (this.active && this.rows.size)
            this.parked.set(this.active.key, { ...this.active, rows: this.rows });
        this.active = scope
            ? { ...scope, key: JSON.stringify([scope.project, scope.commit, scope.slide]) }
            : undefined;
        this.rows = this.active ? (this.parked.get(this.active.key)?.rows ?? new Map()) : new Map();
        if (this.active) this.parked.delete(this.active.key);
    }
    pending(commit: string) {
        return [...this.parked.values()].filter((x) => x.commit === commit).map((x) => x.slide);
    }
}
