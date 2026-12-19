/** End times use ms. WebCodecs repetitionCount excludes the first pass. */
export function frameAt(ends: number[], elapsed: number, repeats: number) {
    const duration = ends[ends.length - 1];
    if (!duration || elapsed < 0) return 0;
    if (elapsed >= duration * (repeats + 1)) return ends.length - 1;
    const position = elapsed % duration;
    return ends.findIndex((end) => end > position);
}

type Decoded = VideoFrame;
type Decoder = {
    tracks: {
        ready: Promise<void>;
        selectedTrack: { frameCount: number; repetitionCount: number } | null;
    };
    decode(options: { frameIndex: number }): Promise<{ image: Decoded }>;
    close(): void;
};
type DecodeClass = new (options: {
    type: string;
    data: ArrayBuffer;
    preferAnimation: boolean;
}) => Decoder;
export async function decodeSequence(bytes: ArrayBuffer, type: string, signal: AbortSignal) {
    const Decoder = (globalThis as typeof globalThis & { ImageDecoder?: DecodeClass }).ImageDecoder;
    if (!Decoder || bytes.byteLength > 16 * 1024 * 1024) throw Error('Use native image fallback');
    const decoder = new Decoder({ type, data: bytes, preferAnimation: true });
    const frames: Decoded[] = [],
        ends: number[] = [];
    const close = () => frames.splice(0).forEach((frame) => frame.close());
    try {
        await decoder.tracks.ready;
        const track = decoder.tracks.selectedTrack;
        if (!track || track.frameCount < 2 || track.frameCount > 240)
            throw Error('Use native image fallback');
        let total = 0,
            decoded = 0;
        for (let i = 0; i < track.frameCount; i++) {
            signal.throwIfAborted();
            const { image } = await decoder.decode({ frameIndex: i });
            frames.push(image);
            decoded += image.displayWidth * image.displayHeight * 4;
            if (decoded > 64 * 1024 * 1024) throw Error('Image timeline exceeds memory budget');
            total += Math.max(1, (image.duration || 100000) / 1000);
            ends.push(total);
        }
        signal.throwIfAborted();
        return { ends, frames, repeats: track.repetitionCount, close };
    } catch (e) {
        close();
        throw e;
    } finally {
        decoder.close();
    }
}
