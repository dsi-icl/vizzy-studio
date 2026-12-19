import { expect, test } from 'bun:test';

import { requiresRoomApproval, type WallForApproval } from './bus.approval';

const wall = (overrides: Partial<WallForApproval>): WallForApproval => ({
    signage: false,
    holder: null,
    ownedByRequester: false,
    otherGalleries: false,
    hasGallery: false,
    ...overrides
});

// GAL-47, decision 5: one policy for every route to a busy wall.
test('Studio goes live directly only on an idle wall, its own session, or with nobody to ask', () => {
    expect(requiresRoomApproval(wall({}), 'studio')).toEqual({ route: 'direct', reason: 'idle' });
    expect(
        requiresRoomApproval(wall({ holder: 'live', ownedByRequester: true }), 'studio')
    ).toEqual({ route: 'direct', reason: 'own' });
    expect(requiresRoomApproval(wall({ holder: 'live' }), 'studio')).toEqual({
        route: 'direct',
        reason: 'no_gallery'
    });
});

test('a Gallery presentation is the room’s, even while its Gallery is away', () => {
    for (const otherGalleries of [true, false, null])
        expect(requiresRoomApproval(wall({ holder: 'gallery', otherGalleries }), 'studio')).toEqual(
            { route: 'approve-in-room' }
        );
    // Someone else's live session with a Gallery in the room, or presence unknown (fails closed).
    for (const otherGalleries of [true, null])
        expect(requiresRoomApproval(wall({ holder: 'live', otherGalleries }), 'studio')).toEqual({
            route: 'approve-in-room'
        });
});

// GAL-66, OPS-89: no direct path onto a signage wall, with or without a Gallery.
test('Studio on a signage wall always waits for an operator', () => {
    for (const holder of ['signage', null, 'live'] as const)
        for (const otherGalleries of [true, false, null])
            expect(
                requiresRoomApproval(wall({ signage: true, holder, otherGalleries }), 'studio')
            ).toEqual({ route: 'approve-by-operator' });
    // The requester's own approved session follows its slides without asking again.
    expect(
        requiresRoomApproval(
            wall({ signage: true, holder: 'live', ownedByRequester: true }),
            'studio'
        )
    ).toEqual({ route: 'direct', reason: 'own' });
});

// Flow review #12: a second Gallery cannot replace another Gallery's presentation unasked.
test('a second Gallery asks the Gallery presenting on the wall', () => {
    expect(
        requiresRoomApproval(wall({ holder: 'gallery', otherGalleries: true }), 'gallery')
    ).toEqual({ route: 'approve-in-room' });
    // Its own presentation, an idle wall, Studio's live draft, or no other Gallery left: direct.
    expect(
        requiresRoomApproval(
            wall({ holder: 'gallery', otherGalleries: true, ownedByRequester: true }),
            'gallery'
        ).route
    ).toBe('direct');
    for (const holder of [null, 'live'] as const)
        expect(requiresRoomApproval(wall({ holder, otherGalleries: true }), 'gallery').route).toBe(
            'direct'
        );
    expect(requiresRoomApproval(wall({ holder: 'gallery' }), 'gallery').route).toBe('direct');
});

// Away Gallery: a Gallery reloading or reconnecting is still the room's say.
test('a wall whose Gallery is briefly away still needs the room', () => {
    expect(
        requiresRoomApproval(
            wall({ holder: 'live', otherGalleries: false, hasGallery: true }),
            'studio'
        )
    ).toEqual({ route: 'approve-in-room' });
    // An idle wall has nothing to take over.
    expect(requiresRoomApproval(wall({ hasGallery: true }), 'studio').route).toBe('direct');
});
