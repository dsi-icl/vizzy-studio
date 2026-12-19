import { afterAll, expect, mock, test } from 'bun:test';

import { Window } from 'happy-dom';

// A document to render into, held still (`#still`) so no animation runs; a stand-in for the room
// reports the wall's light.
const window = new Window({ url: 'http://localhost/#still' });
const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ResizeObserver: class {
        observe() {}
        disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true
};
// The other test files in this process run without a document, but keep Bun's own globals
// (`navigator`, which node:os reads): restore what was there rather than deleting it.
const scope = globalThis as Record<string, unknown>;
const before = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(scope, name)] as const
);
Object.assign(globalThis, globals);
afterAll(async () => {
    for (const [name, descriptor] of before)
        if (descriptor) Object.defineProperty(scope, name, descriptor);
        else delete scope[name];
    await window.happyDOM.close();
});
type Callbacks = { wash: (rgb: string) => void };
let room: Callbacks | undefined;
mock.module('../../src/components/landing/room', () => ({
    LEAVE: { revealMs: 0 },
    LIGHT: { ambientTint: '228,138,88', room: '#000' },
    Room: class {
        camera = [0, 0, 1];
        constructor(_stage: unknown, _still: boolean, on: Callbacks) {
            room = on;
        }
        setBounds() {}
        invalidate() {}
        setCovers() {}
        setStill() {}
        cancelLeave() {}
        destroy() {}
    }
}));

const { createElement, Profiler, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { LandingRoom } = await import('../../src/components/landing/LandingRoom');

test('the wall light reaches the landing without re-rendering it', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let commits = 0;
    const view = createRoot(container as unknown as Element);
    await act(async () =>
        view.render(
            createElement(
                Profiler,
                { id: 'landing', onRender: () => void commits++ },
                createElement(LandingRoom, {
                    covers: [],
                    onOpen: async () => {},
                    onPrepare: () => {}
                })
            )
        )
    );
    const settled = commits;
    const root = container.firstElementChild as unknown as HTMLElement;
    // About eight samples a second for a second of the room's light.
    for (let i = 0; i < 8; i++) await act(async () => room!.wash(`${200 + i},120,80`));
    expect(commits).toBe(settled);
    expect(root.style.getPropertyValue('--wash')).toBe('207,120,80');
    await act(async () => view.unmount());
});
