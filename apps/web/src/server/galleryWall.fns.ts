import type { StageLayout } from '@repo/db/schema';
import { queryOptions } from '@tanstack/react-query';
import { createServerFn } from '@tanstack/react-start';

import { z } from '~/lib/zod';
import { dbCol } from '~/server/collections';

export type GalleryWall = { name: string | null; layout: StageLayout | null };

/**
 * The wall a Gallery is opened for: its name for the room header and its format for the feed
 * (decision 12). The Gallery is open to anyone in the room (decision 37), so this needs no
 * sign-in or enrolled device; it reads in the route loader, so the first paint is already right.
 * It is a public display lookup: the name and format only, for whichever wall `?w=` names. It
 * never decides which wall a device controls; the server sets that in the bus handshake from the
 * device's assigned wall.
 */
export const $getGalleryWall = createServerFn({ method: 'GET' })
    .validator(z.object({ wallId: z.string() }))
    .handler(async ({ data }): Promise<GalleryWall | null> => {
        const wall = await dbCol.walls.findOne({ wallId: data.wallId });
        if (!wall) return null;
        const template = wall.layoutTemplate;
        return {
            name: wall.name?.trim() || null,
            layout: template
                ? {
                      columns: template.columns,
                      rows: template.rows,
                      screenWidth: template.screenWidth,
                      screenHeight: template.screenHeight
                  }
                : null
        };
    });

export const galleryWallQueryOptions = (wallId: string | null) =>
    queryOptions({
        queryKey: ['gallery-wall', wallId],
        queryFn: () => (wallId ? $getGalleryWall({ data: { wallId } }) : null),
        staleTime: 5 * 60_000
    });
