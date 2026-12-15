import { presentationTime } from '../src/lib/playbackTiming';
export { PlaybackClock, syncVideo, DecodedFrameGuard } from '../src/lib/playbackTiming';
type Anchor = { anchorServerTime: number; anchorMediaTime: number };
// Decode a short distance ahead on muted loops. Frames are keyed by media PTS,
// unwrapped to the nearest cycle of the server timeline.
export function frameDeadline(anchor: Anchor, now: number, mediaTime: number, duration: number) {
    const first = anchor.anchorServerTime + (mediaTime - anchor.anchorMediaTime) * 1000;
    return first + Math.round((now - first) / (duration * 1000)) * duration * 1000;
}

export function framePresenter(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    anchor: Anchor,
    clock: () => number
) {
    const duration = video.duration;
    const pixels = video.videoWidth * video.videoHeight;
    if (
        !pixels ||
        !Number.isFinite(duration) ||
        duration < 1 ||
        typeof VideoFrame === 'undefined' ||
        !video.requestVideoFrameCallback ||
        pixels > 1920 * 1080 ||
        !video.muted ||
        !video.loop
    )
        return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const lead = 120;
    const capacity = Math.min(12, Math.floor((48 * 1024 * 1024) / (4 * pixels)));
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const pending: { at: number; frame: VideoFrame }[] = [];
    let shownPtsUs: number | undefined;
    let shown = -Infinity;
    let stopped = false;
    let raf = 0;
    function close() {
        stopped = true;
        cancelAnimationFrame(raf);
        for (const item of pending.splice(0)) item.frame.close();
        canvas.hidden = true;
        video.style.opacity = '';
    }
    function paint(frameTime: number) {
        const now = presentationTime(clock(), frameTime);
        let next;
        while (pending.length && pending[0].at <= now) {
            next?.frame.close();
            next = pending.shift();
        }
        if (next) {
            try {
                context!.drawImage(next.frame, 0, 0, canvas.width, canvas.height);
                shownPtsUs = next.frame.timestamp;
                shown = next.at;
                video.style.opacity = '0';
                canvas.hidden = false;
            } catch {
                close();
            } finally {
                next.frame.close();
            }
        }
        if (!stopped) raf = requestAnimationFrame(paint);
    }
    raf = requestAnimationFrame(paint);
    return {
        get shownPtsUs() {
            return shownPtsUs;
        },
        get lead() {
            return stopped ? 0 : lead;
        },
        close,
        capture(mediaTime: number) {
            if (stopped || video.seeking || video.readyState < 2 || !Number.isFinite(mediaTime))
                return;
            const now = clock();
            const at = frameDeadline(anchor, now + lead, mediaTime, duration);
            if (at <= (pending.at(-1)?.at ?? shown) || at > now + 400 || at < now - 400) return;
            try {
                if (pending.length >= capacity) pending.shift()!.frame.close();
                pending.push({ at, frame: new VideoFrame(video) });
            } catch {
                close();
            }
        }
    };
}

// Disposable acceptance gateways only. Use the same authenticated editor handshake
// and binary clock exchange as the wall. No application data is subscribed.
export function gatewaySampler(index: number, reconnect: () => void) {
    let socket: WebSocket | undefined;
    let port = index ? 29487 : 29486;
    let samples = 0;
    let resumed = 0;
    return {
        async read() {
            if (socket && socket.readyState !== WebSocket.OPEN) {
                if (port !== 29486 || !samples) throw Error('Unexpected gateway loss');
                port = 29487;
                socket = undefined;
                reconnect();
            }
            if (!socket) {
                const ws = new WebSocket('ws://localhost:' + port + '/bus');
                socket = ws;
                ws.binaryType = 'arraybuffer';
                await new Promise<void>((resolve, reject) => {
                    const timer = setTimeout(
                        () => reject(Error('Gateway handshake timeout ' + port)),
                        3000
                    );
                    ws.onopen = () =>
                        ws.send(JSON.stringify({ type: 'hello', specimen: 'editor' }));
                    ws.onclose = () => {
                        clearTimeout(timer);
                        reject(Error('Gateway rejected clock client ' + port));
                    };
                    ws.onmessage = (event) => {
                        if (
                            typeof event.data === 'string' &&
                            JSON.parse(event.data).type === 'hello_authenticated'
                        ) {
                            clearTimeout(timer);
                            resolve();
                        }
                    };
                });
            }
            const ws = socket;
            const sent = new DataView(new ArrayBuffer(9));
            sent.setUint8(0, 8);
            sent.setFloat64(1, Date.now(), true);
            return new Promise<{ t0: number; t1: number; t2: number } | null>((resolve, reject) => {
                const timer = setTimeout(() => reject(Error('Clock sample timed out')), 1500);
                ws.onclose = () => {
                    clearTimeout(timer);
                    resolve(null);
                };
                ws.onmessage = (event) => {
                    if (!(event.data instanceof ArrayBuffer)) return;
                    const data = new DataView(event.data);
                    if (data.byteLength < 25 || data.getUint8(0) !== 9) return;
                    clearTimeout(timer);
                    samples++;
                    if (!index && port === 29487) resumed++;
                    resolve({
                        t0: data.getFloat64(1, true),
                        t1: data.getFloat64(9, true),
                        t2: data.getFloat64(17, true)
                    });
                };
                ws.send(sent.buffer);
            });
        },
        close() {
            socket?.close();
            return { samples, resumed };
        }
    };
}

export { scheduledPlayer } from './playback-scheduled';
