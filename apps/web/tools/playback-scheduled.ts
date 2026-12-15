export type Packet = { ptsUs: number; key: boolean; data: string };

// Absolute index across loops. Compare actual timestamps, including variable frame durations.
export function dueFrame(pts: number[], periodUs: number, elapsedUs: number) {
    const cycle = Math.floor(elapsedUs / periodUs);
    const phase = elapsedUs - cycle * periodUs;
    let lo = 0,
        hi = pts.length;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (pts[mid] <= phase) lo = mid;
        else hi = mid;
    }
    return cycle * pts.length + lo;
}

export function scheduledPlayer(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    packets: Packet[],
    codec: string
) {
    const period = Math.round(video.duration * 1e6);
    const pts = packets.map((p) => p.ptsUs).sort((a, b) => a - b);
    const count = pts.length;
    const data = packets.map((p) => Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0)));
    const capacity = Math.min(
        12,
        Math.floor((48 * 1024 * 1024) / (video.videoWidth * video.videoHeight * 4))
    );
    if (capacity < 2 || pts[count - 1] > period) throw Error('Unsupported size or timestamp range');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d')!;
    const ready = new Map<number, VideoFrame>();
    let next = 0,
        target = 0,
        shown = -1,
        inFlight = 0,
        suspended = true;
    let failure: DOMException | undefined;
    const stats = { peakSlots: 0, decoded: 0, draws: 0, drawMs: 0, capacity };
    const decoder = new VideoDecoder({
        error(e) {
            failure = e;
        },
        output(frame) {
            inFlight--;
            stats.decoded++;
            const id = dueFrame(pts, period, frame.timestamp);
            if (id < target || ready.has(id)) frame.close();
            else ready.set(id, frame);
        }
    });
    function clear() {
        for (const f of ready.values()) f.close();
        ready.clear();
    }
    return {
        stats,
        pause() {
            suspended = true;
            decoder.reset();
            clear();
            inFlight = 0;
        },
        resume() {
            decoder.configure({ codec, optimizeForLatency: true });
            suspended = false;
            next = -1;
        },
        paint(ms: number) {
            if (failure) throw failure;
            if (!suspended) {
                const us = Math.max(0, Math.round(ms * 1000));
                target = dueFrame(pts, period, us);
                if (next < 0) {
                    next = target;
                    while (
                        !packets[next % count].key ||
                        packets[next % count].ptsUs > pts[target % count]
                    )
                        next--;
                }
                for (const [id, frame] of ready) {
                    if (id < target) {
                        frame.close();
                        ready.delete(id);
                    }
                }
                const frame = ready.get(target);
                if (frame) {
                    const begin = performance.now();
                    try {
                        ctx.drawImage(frame, 0, 0);
                    } finally {
                        frame.close();
                        ready.delete(target);
                    }
                    stats.drawMs += performance.now() - begin;
                    stats.draws++;
                    shown = target;
                    video.style.opacity = '0';
                    canvas.hidden = false;
                }
                const end = dueFrame(pts, period, us + 200000);
                while (next <= end && inFlight + ready.size < capacity) {
                    const i = next % count;
                    decoder.decode(
                        new EncodedVideoChunk({
                            type: packets[i].key ? 'key' : 'delta',
                            timestamp: Math.floor(next / count) * period + pts[i],
                            data: data[i]
                        })
                    );
                    next++;
                    inFlight++;
                    stats.peakSlots = Math.max(stats.peakSlots, inFlight + ready.size);
                }
            }
            return shown < 0 ? undefined : pts[shown % count];
        },
        close() {
            if (decoder.state !== 'closed') decoder.close();
            clear();
            if (failure) throw failure;
        }
    };
}
