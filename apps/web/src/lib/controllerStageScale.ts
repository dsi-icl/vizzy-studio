/**
 * How the controller draws the wall in its slot. A landscape slot (a desk) fills its height and
 * scrolls sideways along a wide wall, with the overview to steer. A portrait slot (a phone) shows
 * the whole wall at once (D05/D07 at 390 × 844): filling its height would crop the slide.
 */
export function controllerStageScale(
    slot: { width: number; height: number },
    wall: { width: number; height: number },
    minimum = 0.01
): { scale: number; whole: boolean } {
    const byHeight = slot.height / wall.height;
    const whole = slot.height > slot.width;
    const scale = whole ? Math.min(byHeight, slot.width / wall.width) : byHeight;
    return { scale: Math.max(minimum, scale), whole };
}
