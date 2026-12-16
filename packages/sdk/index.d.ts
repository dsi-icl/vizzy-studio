export type SlideView = {
    id: string;
    cue?: string;
    parameters: Record<string, string | number | boolean>;
};
export type SlideEvent = {
    previous: SlideView | null;
    current: SlideView;
    launchId: string;
    sequence: number;
    effectiveAt: number;
    reason: 'mount' | 'navigate' | 'resync';
};
export function onSlideChange(callback: (event: SlideEvent) => void): () => void;
export interface LayerVisibility {
    phase: 'active' | 'preloading' | 'suspended';
    tile?: { x: number; y: number; w: number; h: number };
    pose?: {
        cx: number;
        cy: number;
        width: number;
        height: number;
        rotation: number;
        scaleX: number;
        scaleY: number;
    };
}
export function onVisibilityChange(callback: (state: LayerVisibility) => void): () => void;
export interface ScreenContext {
    visibility?: LayerVisibility;
    parameters?: Record<string, string | number | boolean>;
    slide?: SlideEvent;
    col?: number;
    row?: number;
    layout?: { columns: number; rows: number; screenWidth: number; screenHeight: number };
}
export type Render = (context: ScreenContext) => Node | void | Promise<Node | void>;
export function defineElement<T extends Render>(render: T): T;
export function h(
    tag: string | ((props: Record<string, unknown>) => Node),
    props: Record<string, unknown> | null,
    ...children: unknown[]
): Node;
export namespace h {
    namespace JSX {
        type Element = Node;
        interface IntrinsicElements {
            [tag: string]: Record<string, unknown>;
        }
    }
}
export function call<T = unknown>(name: string, input?: unknown): Promise<T>;
export function publicState<T = unknown>(): Promise<T | null>;
export function waitUntilReady<T>(promise: Promise<T>): Promise<T>;
export type PresentationSnapshot = {
    slides: { id: string; name: string }[];
    active: string;
    sequence: number;
    canNavigate: boolean;
    canZoom: boolean;
    images: { id: number; width: number; height: number }[];
    preview: boolean;
};
export type NavigationReceipt = { requested: string };
export const presentation: {
    snapshot(): Promise<PresentationSnapshot>;
    zoomImage(
        id: number,
        zoom: { scale: number; centerX: number; centerY: number; final?: boolean }
    ): Promise<{ requested: number }>;
    next(): Promise<NavigationReceipt>;
    previous(): Promise<NavigationReceipt>;
    goTo(id: string): Promise<NavigationReceipt>;
    onChange: typeof onSlideChange;
};
export function dispatch(input: unknown, key?: string): Promise<{ queued: true }>;
export type InputSnapshot = {
    messages: ReadonlyArray<{ sequence: number; data: unknown }>;
    updated: number;
};
export interface StoredCollection<T> {
    get(key: string): { value: T; version: string } | null;
    /** Stage one change against the invocation snapshot. Use null to insert. */
    set(key: string, value: T, expected: string | null): boolean;
    delete(key: string, expected: string): boolean;
}
export interface BackendStore<Scope extends string = 'project' | 'wall'> {
    collection<T>(name: string, scope?: Scope): StoredCollection<T>;
}
export type TaskContinuation<T> = { continueWith: T; progress?: number };
export interface TaskEvent {
    /** Stable across retries and continuations of one scheduled invocation. */
    operation: string;
    task: string;
    run: string;
    store: BackendStore<'project'>;
}
export interface ServiceEvent {
    now: number;
    type: 'start' | 'tick';
    generation: number;
    source: string;
    feeds: Readonly<Record<string, InputSnapshot | undefined>>;
}
export interface BackendEvent {
    services?: Readonly<Record<string, unknown>>;
    /** Host epoch milliseconds sampled at dispatch. */
    now: number;
    store: BackendStore;
    type: 'start' | 'tick';
    wall: string;
    slide?: string;
    transitions: SlideEvent[];
    commands: Array<{ entry: string; input: unknown }>;
    feeds: Readonly<Record<string, InputSnapshot | undefined>>;
}

export interface Representation {
    readonly mimeType: string;
    readonly size: number;
    readonly width?: number;
    readonly height?: number;
    url(): Promise<string>;
    /** Byte interval [start, end), at most 16 MiB per call. */
    range(start: number, end: number): Promise<ArrayBuffer>;
    chunks(): AsyncGenerator<Uint8Array>;
    arrayBuffer(): Promise<ArrayBuffer>;
    revoke(): void;
}
export interface DisplayResource extends Representation {
    readonly variants: readonly (Representation & {
        readonly width: number;
        readonly height: number;
    })[];
    url(options?: { width?: number; original?: boolean }): Promise<string>;
}
export interface ResolvedAsset extends DisplayResource {
    readonly path: string;
    readonly source: 'library' | 'git';
    readonly name: string;
    readonly id?: string;
    readonly version: string;
    readonly aspectRatio?: number;
    readonly blurhash?: string;
    readonly duration?: number;
    readonly poster?: DisplayResource;
    readonly tiles?: Readonly<{
        tileSize: number;
        maxZoom: number;
        format: string;
        grid(z: number): { columns: number; rows: number };
        get(z: number, x: number, y: number, options?: { prefetch?: boolean }): Promise<Blob>;
    }>;
    text(): Promise<string>;
    json<T = unknown>(): Promise<T>;
}
export function asset(path: string): Promise<ResolvedAsset>;
export function Asset(props: {
    src: string;
    alt?: string;
    [key: string]: unknown;
}): HTMLImageElement;
export function assetChunks(path: string): AsyncGenerator<Uint8Array>;

export interface SnapshotInfo {
    clockOffset: number;
    generation: string;
    sequence: number;
    updated: number;
}
export function subscribe<T = unknown>(
    field: string,
    listener: (value: T | null, info: SnapshotInfo) => void
): () => void;

export function subscribeEvents<T = unknown>(
    field: string,
    listener: (value: T, info: SnapshotInfo & { eventSequence: number; gap: boolean }) => void
): () => void;
export function subscribeCue<T = unknown>(
    field: string,
    listener: (value: T, info: SnapshotInfo & { effectiveAt: number; lateBy: number }) => void
): () => void;

/** Estimated server epoch in ms on walls. Falls back to local time until sampled. */
export function timelineProgress(
    at: number,
    duration: number,
    now?: number,
    coastMs?: number
): number;
export function interpolate(from: number, to: number, progress: number): number;
export function serverNow(): number;
/** Map a local animation timestamp into the server epoch, in milliseconds. */
export function presentationTime(now: number, frame: number, sampled?: number): number;
/** Run on each browser frame using the wall clock. Call the returned function on teardown. */
export function onPresentationFrame(render: (now: number) => void): () => void;
