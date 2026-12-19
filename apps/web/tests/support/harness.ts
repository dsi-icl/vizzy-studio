import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, type BrowserContext, type Page } from 'playwright/test';

export interface HarnessActor {
    id: string;
    email: string;
    role: string;
    cookieHeader: string;
}

export interface HarnessDevice {
    deviceId: string;
    kind: 'wall' | 'controller' | 'gallery';
    status: 'active' | 'pending' | 'revoked';
    assignedWallId: string | null;
    privateKey: string;
    publicKey: string;
}

export interface HarnessManifest {
    baseUrl: string;
    actors: Record<string, HarnessActor>;
    fixtures: {
        wallId: string;
        privateProjectId: string;
        privateCommitId: string;
        privateSlideId: string;
        toolbarProjectId: string;
        toolbarCommitId: string;
        toolbarSlideIds: [string, string];
        publicProjectId: string;
        publicCommitId: string;
        publicSlideId: string;
        privatePublishedProjectId: string;
        privatePublishedCommitId: string;
        privatePublishedSlideId: string;
        renderingProjectId: string;
        renderingCommitId: string;
        renderingSlideId: string;
        editorProjectId: string;
        editorCommitId: string;
        editorSlideId: string;
        workspaceRoles?: { project: string; commit: string; slide: string };
        workspaceRelease?: { project: string; commit: string; slide: string };
        convergenceProjectId: string;
        convergenceCommitId: string;
        convergenceSlideId: string;
        webCaptureProjectId: string;
        webCaptureCommitId: string;
        webCaptureSlideId: string;
        externalCaptureUrl: string;
        mediaProjectId: string;
        mediaCommitId: string;
        mediaSlideId: string;
        interactionProjectId: string;
        interactionCommitId: string;
        interactionSlideId: string;
        customRenderProjectId: string;
        slideRailProjectId: string;
        slideRailCommitId: string;
        slideRailSlideId: string;
        multiWallId: string;
        multiWallProjectId: string;
        multiWallCommitId: string;
        multiWallSlideId: string;
        galleryWallId: string;
        galleryAlternateSlideId: string;
        controllerWallId: string;
        ownershipWallId: string;
        mediaWallId: string;
    };
    devices: Record<string, HarnessDevice>;
}

const manifestPath = resolve(process.cwd(), 'apps/web/tests/.fixtures/seed-manifest.json');

/**
 * The open file's editor on Source, by its name. Closed or open review and conflict dialogs
 * keep their own CodeMirror panes and textareas inside the Source region, and an open modal
 * makes this editor inert, so the name both singles it out and waits for the dialog to close.
 */
export function sourceEditor(page: Page) {
    return page
        .getByRole('region', { name: /^Source of / })
        .getByRole('textbox', { name: /^Code editor, / });
}

export function readHarnessManifest(): HarnessManifest {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as HarnessManifest;
    return {
        ...manifest,
        baseUrl: process.env.TEST_BASE_URL || manifest.baseUrl
    };
}

export function actorStorageState(
    actor:
        | 'user_admin'
        | 'user_operator'
        | 'user_editor'
        | 'user_viewer'
        | 'recovery_owner'
        | 'user_signout'
        | 'user_preferences'
): string {
    return resolve(process.cwd(), `apps/web/tests/.auth/${actor}.json`);
}

// SSR includes the cards. The Gallery sets this layout variable in its mount
// effect, once the card's keyboard and pointer handlers have been attached.
export async function waitForGalleryReady(page: Page): Promise<void> {
    await page.waitForFunction(
        () => !!document.documentElement.style.getPropertyValue('--gallery-minimized-left')
    );
}

/**
 * A layer's row in the inspector's Layers tab, which lists layers by name. The editor draws text
 * on its canvas, so the Layers tab is where a layer's name can be read and picked.
 */
export async function layerRow(page: Page, name: string) {
    await page.getByRole('tab', { name: 'Layers' }).click();
    return page.getByRole('tabpanel', { name: 'Layers' }).getByRole('button', {
        name: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' Hide ')
    });
}

/** Selects a layer from the Layers tab and shows it in the Element tab, positioned in pixels. */
/** Selects a layer from the inspector's Layers list and shows its Element settings. */
export async function openLayer(page: Page, name: string): Promise<void> {
    await (await layerRow(page, name)).getByText(name, { exact: true }).click();
    await page.getByRole('tab', { name: 'Element' }).click();
}
export async function selectLayer(page: Page, name: string) {
    await openLayer(page, name);
    await page
        .getByRole('group', { name: 'Units' })
        .getByRole('button', { name: 'Pixels' })
        .click();
    return {
        x: page.getByRole('textbox', { name: 'X, pixels' }),
        y: page.getByRole('textbox', { name: 'Y, pixels' })
    };
}

/**
 * ⌘S opens *Save version* (STU-P-46); saving with its default note makes the version. Like the
 * bar's Save version button, the shortcut does nothing while an earlier save is still running.
 */
export async function saveVersion(page: Page): Promise<void> {
    await expect(page.getByRole('button', { name: 'Save version', exact: true })).toBeEnabled();
    await page.keyboard.press('ControlOrMeta+s');
    await page
        .getByRole('dialog', { name: 'Save version' })
        .getByRole('button', { name: 'Save version' })
        .click();
}

/**
 * Ends the Gallery presentation. Closing it is not the end any more: *Hold to end* is (decision
 * 9), and its *End presentation now* alternative ends from the keyboard: the first press arms
 * it, the second ends (GAL-38). The standard controller draws that action in its own side bar
 * inside the presentation's frame.
 */
export async function endGalleryPresentation(gallery: Page): Promise<void> {
    const name = 'End presentation now';
    const own = gallery.getByRole('button', { name });
    const end = (await own.count())
        ? own
        : gallery.frameLocator('iframe[title^="Controller for "]').getByRole('button', { name });
    await end.focus();
    await end.press('Enter');
    await end.press('Enter');
}

/**
 * Holds the page's scripts so it stays server-rendered: what a person does before hydration.
 * Open the page with `waitUntil: 'commit'`, act on it, then call the returned `release`.
 */
export async function holdHydration(page: Page): Promise<() => void> {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\.m?js(\?.*)?$/, async (route) => {
        await held;
        await route.continue();
    });
    return release;
}

export async function waitForFonts(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await document.fonts.ready;
    });
}

export async function waitForCanvasReady(page: Page, canvasSelector: string): Promise<void> {
    await expect
        .poll(
            async () => {
                return page.locator(canvasSelector).evaluateAll(
                    (canvases) =>
                        canvases.length > 0 &&
                        canvases.every((canvas) => {
                            const bounds = canvas.getBoundingClientRect();
                            return bounds.width > 0 && bounds.height > 0;
                        })
                );
            },
            { timeout: 15_000, intervals: [50, 100, 150, 250, 500] }
        )
        .toBe(true);

    await page.evaluate(
        () =>
            new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            })
    );
}

export async function waitForWallBusReady(page: Page): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(() =>
                    Boolean((window as Window & { __WALL_ENGINE__?: unknown }).__WALL_ENGINE__)
                ),
            { timeout: 10_000, intervals: [25, 50, 100, 200] }
        )
        .toBe(true);

    await page.evaluate(async () => {
        const engine = (
            window as Window & {
                __WALL_ENGINE__?: { onReady: (callback: () => void) => () => void };
            }
        ).__WALL_ENGINE__;
        if (!engine) throw new Error('Wall engine was not created');
        await new Promise<void>((resolve) => {
            engine.onReady(resolve);
        });
    });
}

export async function waitForWallHydrated(
    page: Page,
    input: { source: 'live' | 'gallery'; foregroundLayerCount: number }
): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(() => {
                    const engine = (
                        window as Window & {
                            __WALL_ENGINE__?: {
                                boundSource?: 'live' | 'gallery';
                                layers: Map<number, unknown>;
                            };
                        }
                    ).__WALL_ENGINE__;
                    return {
                        source: engine?.boundSource ?? null,
                        foregroundLayerCount: engine?.layers.size ?? -1
                    };
                }),
            { timeout: 20_000, intervals: [50, 100, 200, 400, 800] }
        )
        .toEqual({
            source: input.source,
            foregroundLayerCount: input.foregroundLayerCount
        });

    await expect(page.locator('div.pointer-events-none.absolute.inset-0.bg-black')).toHaveCSS(
        'opacity',
        '0',
        { timeout: 15_000 }
    );
    await waitForFonts(page);
    await page.evaluate(
        () =>
            new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            })
    );
}

export async function readWallRuntimeState(page: Page): Promise<{
    source: 'live' | 'gallery' | null;
    foregroundLayerCount: number;
}> {
    return page.evaluate(() => {
        const engine = (
            window as Window & {
                __WALL_ENGINE__?: {
                    boundSource?: 'live' | 'gallery';
                    layers: Map<number, unknown>;
                };
            }
        ).__WALL_ENGINE__;
        return {
            source: engine?.boundSource ?? null,
            foregroundLayerCount: engine?.layers.size ?? -1
        };
    });
}

export async function waitForWallCleared(page: Page): Promise<void> {
    await expect
        .poll(() => readWallRuntimeState(page), {
            timeout: 20_000,
            intervals: [50, 100, 200, 400, 800]
        })
        .toEqual({ source: null, foregroundLayerCount: 0 });
}

export type RuntimeEngineKey =
    | '__EDITOR_ENGINE__'
    | '__WALL_ENGINE__'
    | '__CONTROLLER_ENGINE__'
    | '__GALLERY_ENGINE__';

/**
 * Close the current runtime socket as if the connection was interrupted, then
 * require the reconnecting client to replace it with an open socket. Product
 * state is asserted separately by the calling workflow after authentication
 * and scope recovery have completed.
 */
export async function forceRuntimeReconnect(
    page: Page,
    engineKey: RuntimeEngineKey
): Promise<void> {
    await page.evaluate((key) => {
        type HarnessEngine = {
            ws?: WebSocket;
            bus?: { ws: WebSocket; status: string };
            connectionStatus?: string;
        };
        const harnessWindow = window as unknown as Window & {
            __HARNESS_PREVIOUS_RUNTIME_SOCKET__?: WebSocket;
        } & Record<string, unknown>;
        const engine = harnessWindow[key] as HarnessEngine | undefined;
        const socket = engine?.ws ?? engine?.bus?.ws;
        if (!engine || !socket) throw new Error(`${key} runtime socket was not available`);
        harnessWindow.__HARNESS_PREVIOUS_RUNTIME_SOCKET__ = socket;
        socket.close(4100, 'Playwright forced reconnect');
    }, engineKey);

    await expect
        .poll(
            () =>
                page.evaluate((key) => {
                    type HarnessEngine = {
                        ws?: WebSocket;
                        bus?: { ws: WebSocket; status: string };
                        connectionStatus?: string;
                    };
                    const harnessWindow = window as unknown as Window & {
                        __HARNESS_PREVIOUS_RUNTIME_SOCKET__?: WebSocket;
                    } & Record<string, unknown>;
                    const engine = harnessWindow[key] as HarnessEngine | undefined;
                    const socket = engine?.ws ?? engine?.bus?.ws;
                    return {
                        connected:
                            (engine?.connectionStatus ?? engine?.bus?.status) === 'connected',
                        replaced:
                            Boolean(socket) &&
                            socket !== harnessWindow.__HARNESS_PREVIOUS_RUNTIME_SOCKET__,
                        open: socket?.readyState === WebSocket.OPEN
                    };
                }, engineKey),
            { timeout: 15_000, intervals: [25, 50, 100, 200, 400] }
        )
        .toEqual({ connected: true, replaced: true, open: true });

    await page.evaluate(() => {
        delete (window as Window & { __HARNESS_PREVIOUS_RUNTIME_SOCKET__?: WebSocket })
            .__HARNESS_PREVIOUS_RUNTIME_SOCKET__;
    });
}

export async function installDeviceIdentity(
    context: BrowserContext,
    input: {
        kind: 'wall' | 'controller' | 'gallery';
        device: HarnessDevice;
        wallId: string;
        col?: number;
        row?: number;
        display?: string;
    }
): Promise<void> {
    const col = input.col ?? 0;
    const row = input.row ?? 0;
    const display = (input.display ?? 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const suffix = display ? display.slice(0, 64) : 'default';
    const key = `vizzy_device_identity_${input.kind}_c${col}r${row}_${input.wallId}_${suffix}`;
    const value = JSON.stringify({
        v: 1,
        pub: JSON.parse(input.device.publicKey),
        priv: JSON.parse(input.device.privateKey)
    });

    await context.addInitScript(
        ({ storageKey, storageValue }) => {
            // Init scripts also run in each new page's opaque-origin about:blank, where
            // reading localStorage throws; only the application origin needs the identity.
            if (window.origin === 'null') return;
            window.localStorage.setItem(storageKey, storageValue);
        },
        { storageKey: key, storageValue: value }
    );
}
