import type { Packet } from './playback-scheduled';

// Lab fixtures only. framecrc supplies the timing and byte lengths for a stream copy.
// H.264 access units are in decode order, which may differ from display order.
export function readPackets(index: string, bytes: Uint8Array, avc: boolean) {
    const timebase = /^#tb 0:\s*(\d+)\/(\d+)/m.exec(index);
    if (!timebase || !index.includes('#codec_id 0: ' + (avc ? 'h264' : 'vp8')))
        throw Error('Expected VP8 WebM or H.264 MP4');
    const tick = (1e6 * Number(timebase[1])) / Number(timebase[2]);
    const packets: Packet[] = [];
    let offset = 0;
    let codec = avc ? '' : 'vp8';
    for (const line of index.split('\n')) {
        if (!line.startsWith('0,')) continue;
        const fields = line.split(',');
        const size = Number(fields[4]);
        const ptsUs = Math.round(Number(fields[2]) * tick);
        if (
            !Number.isSafeInteger(size) ||
            size <= 0 ||
            offset + size > bytes.length ||
            !Number.isSafeInteger(ptsUs) ||
            ptsUs < 0
        )
            throw Error('Invalid media packet');
        const data = bytes.subarray(offset, offset + size);
        offset += size;
        let key = !(data[0] & 1);
        if (avc) {
            key = false;
            for (let i = 3; i < data.length; i++) {
                if (data[i - 3] !== 0 || data[i - 2] !== 0 || data[i - 1] !== 1) continue;
                const type = data[i] & 31;
                if (type === 5) key = true;
                if (type === 7 && !codec)
                    codec = 'avc1.' + Buffer.from(data.subarray(i + 1, i + 4)).toString('hex');
            }
        }
        packets.push({ key, ptsUs, data: Buffer.from(data).toString('base64') });
    }
    if (
        !codec ||
        offset !== bytes.length ||
        !packets[0]?.key ||
        packets[0].ptsUs !== 0 ||
        new Set(packets.map((p) => p.ptsUs)).size !== packets.length
    )
        throw Error('Expected complete packets with unique timestamps and a keyframe at zero');
    return { packets, codec };
}

export function demux(path: string, avc: boolean) {
    function stream(format: string) {
        const { stdout, stderr, exitCode } = Bun.spawnSync([
            process.env.FFMPEG_PATH || 'ffmpeg',
            '-nostdin',
            '-v',
            'error',
            '-i',
            path,
            '-map',
            '0:v:0',
            '-c:v',
            'copy',
            ...(avc ? ['-bsf:v', 'h264_mp4toannexb'] : []),
            '-f',
            format,
            '-'
        ]);
        if (exitCode !== 0) throw Error(stderr.toString());
        return stdout;
    }
    return readPackets(stream('framecrc').toString(), stream('data'), avc);
}
