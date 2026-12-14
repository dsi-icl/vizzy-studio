export type Snapshot = {
    type: 'workspace_public';
    wall: string;
    project: string;
    commit: string;
    generation: string;
    sequence: number;
    updated: number;
    value: unknown;
};
const current = new Map<object, Snapshot>();
const listeners = new Set<(snapshot: Snapshot) => void>();
export function acceptSnapshot(bus: object, snapshot: Snapshot) {
    const last = current.get(bus);
    if (
        last &&
        last.generation === snapshot.generation &&
        last.commit === snapshot.commit &&
        last.sequence >= snapshot.sequence
    )
        return;
    current.set(bus, snapshot);
    for (const listener of listeners) listener(snapshot);
}
export function clearSnapshot(bus: object) {
    current.delete(bus);
}
export function followSnapshot(wall: string, project: string, commit: string, port: MessagePort) {
    const send = (snapshot: Snapshot) => {
        if (snapshot.wall === wall && snapshot.project === project && snapshot.commit === commit)
            port.postMessage({
                ...snapshot,
                clockOffset:
                    typeof window !== 'undefined' && window.__WALL_ENGINE__
                        ? window.__WALL_ENGINE__.getServerTime() - Date.now()
                        : 0
            });
    };
    listeners.add(send);
    current.forEach(send);
    return () => listeners.delete(send);
}
