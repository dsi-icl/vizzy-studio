export function sameGateways(
    before: Set<string>,
    after: { stale: boolean; readiness: string; members: Array<{ boot: string }> }
) {
    return (
        !after.stale &&
        after.readiness !== 'incompatible' &&
        before.size === after.members.length &&
        after.members.every((m) => before.has(m.boot))
    );
}
