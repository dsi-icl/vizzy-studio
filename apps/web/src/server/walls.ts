import '@tanstack/react-start/server-only';
import { clusterWallCount } from '~/server/bus/bus.binding';
import { dbCol } from '~/server/collections';

export async function listWalls() {
    const walls = await dbCol.walls.find({}, { sort: { lastSeen: -1 } });
    return walls.map((wall) => ({
        ...wall,
        connectedNodes: clusterWallCount(wall.wallId)
    }));
}
