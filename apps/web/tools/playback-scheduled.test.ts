import { expect, test } from 'bun:test';

import { readPackets } from './playback-demux';
import { dueFrame } from './playback-scheduled';

test('selects actual PTS at boundaries, after a stall and across loops', () => {
    const pts = [0, 12000, 47000, 105000];
    expect(
        [0, 11999, 12000, 104999, 105000, 199999, 200000, 847000].map((at) =>
            dueFrame(pts, 200000, at)
        )
    ).toEqual([0, 0, 1, 2, 3, 3, 4, 18]);
});

test('preserves H.264 decode order and identifies the IDR and profile', () => {
    const index = '#tb 0: 1/1000\n#codec_id 0: h264\n0,-10,0,10,11\n0,0,20,10,4\n0,10,10,10,4';
    const data = new Uint8Array([0, 0, 1, 103, 100, 0, 30, 0, 0, 1, 101, 0, 0, 1, 65, 0, 0, 1, 1]);
    const { packets, codec } = readPackets(index, data, true);
    expect(codec).toBe('avc1.64001e');
    expect(packets.map((p) => [p.key, p.ptsUs])).toEqual([
        [true, 0],
        [false, 20000],
        [false, 10000]
    ]);
    expect(() => readPackets(index, data.slice(1), true)).toThrow();
    expect(() => readPackets(index.replace('20,10', '10,10'), data, true)).toThrow();
});

test('VP8 uses the stream time base and requires a keyframe at zero', () => {
    const index = '#tb 0: 1/30\n#codec_id 0: vp8\n0,0,0,1,1\n0,1,1,1,1';
    expect(readPackets(index, new Uint8Array([0, 1]), false).packets[1]).toMatchObject({
        key: false,
        ptsUs: 33333
    });
    expect(() => readPackets(index, new Uint8Array([1, 1]), false)).toThrow();
});
