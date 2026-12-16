import { afterAll, afterEach, expect, mock, test } from 'bun:test';

import type { LayerWithWallComponentState } from './types';
import type { WallEngine as WallEngineType } from './wallEngine';

mock.module('./busClient', () => ({ BusClient: class {} }));
const { WallEngine } = await import('./wallEngine');

const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;

afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
});
afterAll(() => mock.restore());

test('a legacy video launched on the wall loops using its loaded media duration', () => {
    const animationFrames = new Map<number, FrameRequestCallback>();
    let nextAnimationFrameId = 0;
    globalThis.requestAnimationFrame = (callback) => {
        const id = ++nextAnimationFrameId;
        animationFrames.set(id, callback);
        return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
        animationFrames.delete(id);
    };

    let videoFrameCallback: VideoFrameRequestCallback | undefined;
    const video = {
        currentTime: 0,
        duration: 10,
        readyState: 2,
        playbackRate: 1,
        play: () => Promise.resolve(),
        pause: () => {},
        requestVideoFrameCallback: (callback: VideoFrameRequestCallback) => {
            videoFrameCallback = callback;
            return 1;
        }
    } as unknown as HTMLVideoElement;
    const layer = {
        numericId: 12,
        type: 'video',
        url: '/api/assets/legacy.mp4',
        duration: 0,
        loop: true,
        rvfcActive: false,
        playback: { status: 'playing', anchorMediaTime: 0, anchorServerTime: 1_000 },
        config: { cx: 0, cy: 0, width: 100, height: 100 }
    } as LayerWithWallComponentState;
    const engine = Object.assign(Object.create(WallEngine.prototype), {
        layers: new Map(),
        active: new Set(),
        playbackStartRafs: new Map(),
        playbackDriftRafs: new Map(),
        getServerTime: () => 26_000
    }) as WallEngineType;

    engine.registerLayer(layer, video);
    const [startId, startFrame] = animationFrames.entries().next().value!;
    animationFrames.delete(startId);
    startFrame(0);

    // The timeline says 25 seconds, but the ten-second file should show second five.
    expect(video.currentTime).toBe(5);

    // The ongoing drift controller must use the same fallback after startup.
    video.currentTime = 1;
    videoFrameCallback!(0, {} as VideoFrameCallbackMetadata);
    expect(video.currentTime).toBe(5);
    const stale = videoFrameCallback!;
    engine.registerLayer(layer, video);
    video.currentTime = 8;
    stale(0, {} as VideoFrameCallbackMetadata);
    expect(video.currentTime).toBe(8);
    if (layer.type !== 'video') throw Error('Expected video');
    layer.playback = { status: 'playing', anchorServerTime: 27000, anchorMediaTime: 2 };
    engine.registerLayer(layer, video);
    expect(video.currentTime).toBe(2);
    const replacement = { ...video, currentTime: 0 } as HTMLVideoElement;
    engine.registerLayer(
        { ...layer, playback: { status: 'playing', anchorMediaTime: 0, anchorServerTime: 1000 } },
        replacement
    );
    expect(replacement.currentTime).toBe(2);
    const pause = { status: 'paused', anchorMediaTime: 6, anchorServerTime: 0 };
    (engine as unknown as { handleMessage: (event: { data: string }) => void }).handleMessage({
        data: JSON.stringify({ type: 'video_sync', numericId: 12, playback: pause })
    });
    engine.registerLayer(layer, video);
    expect(video.currentTime).toBe(6);
});
