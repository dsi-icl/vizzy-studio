import { expect, test } from 'bun:test';

import {
    PresentationStopRefused,
    mayStopPresentation,
    presenterOf,
    stopPresentation,
    type StopSources,
    type WallForStop
} from './presentationStop';

const operator = { email: 'operator@example.test', role: 'operator' };
const admin = { email: 'admin@example.test', role: 'admin' };
const editor = { email: 'editor@example.test', role: 'user' };
const unknown = { email: 'unknown@example.test', role: 'superuser' };

function walls(wall: WallForStop, options: { signage?: boolean } = {}) {
    const released: Array<[string, number]> = [];
    const recorded: Parameters<StopSources['record']>[0][] = [];
    const sources: StopSources = {
        wall: async (wallId) => (wallId === wall.wallId ? wall : null),
        liveOwner: async (_wallId, revision) =>
            revision === wall.bindingRevision ? 'presenter@example.test' : null,
        personName: async (email) => (email === 'presenter@example.test' ? 'Pat Presenter' : null),
        projectName: async () => 'Harbour Study',
        playsSignage: async () => options.signage === true,
        release: async (wallId, revision) => {
            released.push([wallId, revision]);
            return true;
        },
        record: async (entry) => {
            recorded.push(entry);
        }
    };
    return { sources, released, recorded };
}

const live: WallForStop = {
    wallId: 'lobby',
    name: 'Lobby',
    boundSource: 'live',
    boundProjectId: 'p1',
    bindingRevision: 7
};

async function refused(work: Promise<unknown>) {
    try {
        await work;
        return false;
    } catch (error) {
        return error instanceof PresentationStopRefused;
    }
}

test('the wall page is for whoever manages walls; Studio’s stop is for administrators only', async () => {
    expect(mayStopPresentation(operator, 'wall')).toBe(true);
    expect(mayStopPresentation(admin, 'wall')).toBe(true);
    expect(mayStopPresentation(admin, 'studio')).toBe(true);
    for (const actor of [operator, editor, unknown, null])
        expect(mayStopPresentation(actor, 'studio')).toBe(false);
    for (const actor of [editor, unknown, null])
        expect(mayStopPresentation(actor, 'wall')).toBe(false);

    for (const actor of [editor, operator]) {
        const { sources, released, recorded } = walls(live);
        expect(
            await refused(
                stopPresentation(actor, { wallId: 'lobby', revision: 7, via: 'studio' }, sources)
            )
        ).toBe(true);
        expect(released).toEqual([]);
        expect(recorded).toEqual([]);
    }
});

test('the confirmation names the wall, the project and who presents it', async () => {
    expect(await presenterOf('lobby', walls(live).sources)).toEqual({
        wallId: 'lobby',
        wallName: 'Lobby',
        revision: 7,
        source: 'live',
        projectId: 'p1',
        projectName: 'Harbour Study',
        presenterEmail: 'presenter@example.test',
        presenterName: 'Pat Presenter'
    });
    const gallery = await presenterOf('lobby', walls({ ...live, boundSource: 'gallery' }).sources);
    expect(gallery?.presenterEmail).toBeNull();
    expect(gallery?.source).toBe('gallery');
    // Nothing shown, or a signage loop: nothing this stop may end.
    expect(await presenterOf('lobby', walls({ ...live, boundProjectId: null }).sources)).toBeNull();
    expect(
        await presenterOf('lobby', walls({ ...live, boundSource: 'signage' }).sources)
    ).toBeNull();
});

test('an operator’s clear ends what it named and records who stopped whose presentation', async () => {
    const { sources, released, recorded } = walls(live);
    await stopPresentation(operator, { wallId: 'lobby', revision: 7, via: 'wall' }, sources);
    expect(released).toEqual([['lobby', 7]]);
    expect(recorded).toEqual([
        {
            actorId: 'operator@example.test',
            wallId: 'lobby',
            projectId: 'p1',
            changes: {
                via: 'wall',
                roomAsked: false,
                source: 'live',
                presenter: 'presenter@example.test',
                presenterName: 'Pat Presenter'
            }
        }
    ]);
});

test('a stop ends only the presentation it named, and never a signage loop', async () => {
    const moved = walls(live);
    let message = '';
    try {
        await stopPresentation(
            admin,
            { wallId: 'lobby', revision: 6, via: 'studio' },
            moved.sources
        );
    } catch (error) {
        message = (error as Error).message;
    }
    expect(message).toContain('Wall binding changed');
    expect(moved.released).toEqual([]);

    const signage = walls(live, { signage: true });
    expect(
        await refused(
            stopPresentation(admin, { wallId: 'lobby', revision: 7, via: 'wall' }, signage.sources)
        )
    ).toBe(true);
    expect(signage.released).toEqual([]);
    expect(signage.recorded).toEqual([]);
});
