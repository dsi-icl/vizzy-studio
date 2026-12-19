import { hkdfSync, randomBytes, randomUUID } from 'node:crypto';

const day = 86400000;
type Ring = {
    v: 1;
    installation: string;
    generation: number;
    created: number;
    key: string;
    previous?: string;
};
export function nextRing(old: Ring | null, now: number): Ring {
    if (old) {
        if (
            old.v !== 1 ||
            !old.installation ||
            !Number.isSafeInteger(old.generation) ||
            old.generation < 1 ||
            !Number.isFinite(old.created) ||
            Buffer.from(old.key, 'base64').length !== 32
        )
            throw Error('Invalid recovery key configuration');
        if (now - old.created < 90 * day) {
            if (old.previous && now - old.created >= 8 * day) {
                const { previous: _, ...current } = old;
                return current;
            }
            return old;
        }
    }
    return {
        v: 1,
        installation: old?.installation ?? randomUUID(),
        generation: (old?.generation ?? 0) + 1,
        created: now,
        key: randomBytes(32).toString('base64'),
        ...(old ? { previous: old.key } : {})
    };
}
export function deriveRecovery(ring: Ring, scope: string) {
    const derive = (key: string, generation: number) =>
        Buffer.from(
            hkdfSync(
                'sha256',
                Buffer.from(key, 'base64'),
                ring.installation,
                'vizzy:studio:recovery:v3:' + generation + ':' + scope,
                32
            )
        );
    return {
        generation: ring.generation,
        keys: [
            derive(ring.key, ring.generation),
            ...(ring.previous ? [derive(ring.previous, ring.generation - 1)] : [])
        ]
    };
}
