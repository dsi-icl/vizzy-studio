export type ProbeWall = {
    launchId?: string | null;
    timingProbe?: { launch: string; until: number } | null;
};
export function probeActive(wall: ProbeWall | null, now: number) {
    const probe = wall?.timingProbe;
    return (
        !!probe &&
        !!wall?.launchId &&
        probe.launch === wall.launchId &&
        probe.until > now &&
        probe.until - now <= 300000
    );
}
export function frameStats(frames: number[]) {
    if (!frames.length) return { p95: 0, max: 0 };
    const ordered = [...frames].sort((a, b) => a - b);
    return { p95: ordered[Math.ceil(ordered.length * 0.95) - 1], max: ordered.at(-1)! };
}

// The first 25 bytes remain the standard pong for existing clients.
export function timingPong(base: ArrayBuffer, launch: string, until: number) {
    const bytes = new TextEncoder().encode(launch);
    const data = new Uint8Array(33 + bytes.length);
    data.set(new Uint8Array(base));
    new DataView(data.buffer).setFloat64(25, until, true);
    data.set(bytes, 33);
    return data.buffer;
}
export function probeLease(view: DataView, launch: string | undefined, now: number) {
    if (!launch || view.byteLength <= 33) return 0;
    const grant = new TextDecoder().decode(
        new Uint8Array(view.buffer, view.byteOffset + 33, view.byteLength - 33)
    );
    const remaining = view.getFloat64(25, true) - now;
    return launch === grant && remaining > 0 && remaining <= 300000 ? Math.min(4500, remaining) : 0;
}
