/** Lowest-delay NTP sample over a moving window. A steady stream of pongs
 * must not keep an old best sample alive indefinitely. Times in ms. */
export class PlaybackClock {
    private samples: { at: number; delay: number; offset: number }[] = [];
    reset() {
        this.samples = [];
    }
    observe({ t0, t1, t2 }: { t0: number; t1: number; t2: number }, at = Date.now()) {
        const delay = at - t0 - (t2 - t1);
        if (!Number.isFinite(delay) || delay < 0 || delay > 2000 || t2 < t1 || at < t0) return;
        this.samples = this.samples.filter((s) => at >= s.at && at - s.at < 10000);
        this.samples.push({ at, delay, offset: (t1 - t0 + (t2 - at)) / 2 });
        this.samples.sort((a, b) => a.delay - b.delay || b.at - a.at);
    }
    now() {
        return Date.now() + (this.samples[0]?.offset ?? 0);
    }
}

type Anchor = { anchorMediaTime: number; anchorServerTime: number };
/** Server anchors are ms, media time and drift are seconds. */
export function videoCorrection(
    pb: Anchor,
    now: number,
    current: number,
    duration: number,
    loop: boolean
) {
    const elapsed = pb.anchorMediaTime + Math.max(0, now - pb.anchorServerTime) / 1000;
    const bounded = Number.isFinite(duration) && duration > 0;
    const target = bounded ? (loop ? elapsed % duration : Math.min(duration, elapsed)) : elapsed;
    let drift = target - current;
    if (loop && bounded && Math.abs(drift) > duration / 2) drift -= Math.sign(drift) * duration;
    const distance = Math.abs(drift);
    const seek = distance > 0.5;
    // Small, stable speed steps avoid asking the decoder for a different
    // playbackRate on every frame. Ignore sub-frame clock noise near the anchor.
    const milliseconds = Math.round(distance * 1000);
    const adjustment = milliseconds <= 20 ? 0 : milliseconds <= 35 ? 0.025 : 0.05;
    const ended = bounded && !loop && elapsed >= duration;
    return {
        target,
        seek,
        rate: seek || ended ? 1 : 1 + Math.sign(drift) * adjustment,
        ended
    };
}

export function syncVideo(
    video: HTMLVideoElement,
    pb: Anchor,
    now: number,
    duration: number,
    loop: boolean
) {
    const correction = videoCorrection(
        pb,
        now,
        video.currentTime,
        duration > 0 && Number.isFinite(duration) ? duration : video.duration,
        loop
    );
    if (!video.seeking) {
        const { target, seek, rate, ended } = correction;
        if (video.playbackRate !== rate) video.playbackRate = rate;
        if (seek || (ended && video.currentTime !== target && !video.ended))
            video.currentTime = target;
    }
    return correction;
}
