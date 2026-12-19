import '@tanstack/react-start/server-only';
import { dbCol } from '~/server/collections';

/** The facility's displays: each wall with a layout, which content is made for. */
export async function listWallLayoutTemplates() {
    const walls = await dbCol.walls.find({ layoutTemplate: { $ne: null } }, { sort: { name: 1 } });
    return walls
        .filter((wall) => wall.layoutTemplate)
        .map((wall) => ({
            wallId: wall.wallId,
            name: wall.name,
            layout: wall.layoutTemplate!
        }));
}
