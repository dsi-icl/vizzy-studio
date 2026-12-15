import { z } from './zod';
const point = z.object({
    at: z.number().int().min(0).max(3600000),
    dx: z.number().min(-100000).max(100000),
    dy: z.number().min(-100000).max(100000),
    turn: z.number().min(-3600).max(3600),
    opacity: z.number().min(0).max(1)
});
export const motionSchema = z.object({
    easing: z.enum(['linear', 'smooth']),
    repeat: z.boolean(),
    frames: z
        .array(point)
        .min(2)
        .max(32)
        .refine(
            (frames) =>
                frames[0]?.at === 0 && frames.every((f, i) => i === 0 || f.at > frames[i - 1].at)
        )
});
export type Motion = z.infer<typeof motionSchema>;
export const entrance: Motion = {
    easing: 'smooth',
    repeat: false,
    frames: [
        { at: 0, dx: 0, dy: 80, turn: 0, opacity: 0 },
        { at: 1000, dx: 0, dy: 0, turn: 0, opacity: 1 }
    ]
};
export function poseAt(track: Motion, elapsed: number) {
    const { frames } = track;
    const end = frames[frames.length - 1];
    const t = Math.max(0, elapsed);
    const phase = track.repeat ? t % end.at : t;
    if (phase >= end.at) return end;
    const i = frames.findIndex((f) => f.at > phase);
    const a = frames[i - 1],
        b = frames[i];
    const u = (phase - a.at) / (b.at - a.at);
    const k = track.easing === 'linear' ? u : u * u * (3 - 2 * u);
    const mix = (x: number, y: number) => x + (y - x) * k;
    return {
        dx: mix(a.dx, b.dx),
        dy: mix(a.dy, b.dy),
        turn: mix(a.turn, b.turn),
        opacity: mix(a.opacity, b.opacity)
    };
}
