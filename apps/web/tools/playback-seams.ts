export type SeamSample = { at: number; strip: string; ptsUs: number };

// Compare the same strip by wall time, then independently by decoded media time.
// One PTS may be held across several refreshes or recur on another loop.
export function compareSeams(left: SeamSample[], right: SeamSample[], periodMs: number) {
    const strips = new Map<number, string>();
    const divergent = new Set<number>();
    const common = new Set<number>();
    for (const sample of left) {
        if (strips.has(sample.ptsUs) && strips.get(sample.ptsUs) !== sample.strip)
            divergent.add(sample.ptsUs);
        strips.set(sample.ptsUs, sample.strip);
    }
    let pairs = 0,
        equal = 0,
        samePtsMismatch = 0,
        tightPairs = 0,
        tightMismatch = 0;
    let maxSamePtsChannelDelta = 0;
    const gaps: number[] = [];
    for (const sample of right) {
        if (strips.has(sample.ptsUs)) {
            common.add(sample.ptsUs);
            if (strips.get(sample.ptsUs) !== sample.strip) divergent.add(sample.ptsUs);
        }
        if (!left.length) continue;
        const near = left.reduce((a, b) =>
            Math.abs(a.at - sample.at) < Math.abs(b.at - sample.at) ? a : b
        );
        const offset = Math.abs(near.at - sample.at);
        if (offset > 10) continue;
        pairs++;
        const matches = near.strip === sample.strip;
        if (offset <= 2) {
            tightPairs++;
            if (!matches) tightMismatch++;
        }
        if (matches) equal++;
        else if (near.ptsUs === sample.ptsUs) {
            samePtsMismatch++;
            for (let i = 0; i < sample.strip.length; i++) {
                maxSamePtsChannelDelta = Math.max(
                    maxSamePtsChannelDelta,
                    Math.abs(sample.strip.charCodeAt(i) - near.strip.charCodeAt(i))
                );
            }
        } else {
            const delta = (near.ptsUs - sample.ptsUs) / 1000;
            gaps.push(Math.abs(delta - Math.round(delta / periodMs) * periodMs));
        }
    }
    gaps.sort((a, b) => a - b);
    return {
        pairs,
        equal,
        samePtsMismatch,
        maxSamePtsChannelDelta,
        differentPtsMismatch: gaps.length,
        mismatchGapP50Ms: gaps[Math.floor(gaps.length / 2)] ?? null,
        mismatchGapMaxMs: gaps.at(-1) ?? null,
        tightPairs,
        tightMismatch,
        commonPts: common.size,
        divergentPts: [...common].filter((pts) => divergent.has(pts)).length
    };
}
