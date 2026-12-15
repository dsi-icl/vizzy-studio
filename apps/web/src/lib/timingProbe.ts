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
