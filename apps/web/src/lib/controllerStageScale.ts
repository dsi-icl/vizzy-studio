/**
 * How the controller draws the wall in its slot. A portrait slot (a phone) shows the whole wall
 * at once (D05/D07 at 390 × 844): filling its height would crop the slide. Elsewhere the whole
 * wall shows too unless that would draw it at less than half its height-filling size; then a
 * wide wall fills the height and scrolls sideways, with the overview to steer.
 */
export function controllerStageScale(
    slot: { width: number; height: number },
    wall: { width: number; height: number },
    minimum = 0.01
): { scale: number; whole: boolean } {
    const byHeight = slot.height / wall.height;
    const contained = Math.min(byHeight, slot.width / wall.width);
    const whole = slot.height > slot.width || contained * 2 >= byHeight;
    const scale = whole ? contained : byHeight;
    return { scale: Math.max(minimum, scale), whole };
}
