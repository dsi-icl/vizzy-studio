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
export interface ScreenContext {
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
export function dispatch(input: unknown): Promise<{ queued: true }>;
export type BitcoinTransaction = { hash: string; time: number; outputs: number; satoshis: number };
export type BitcoinSnapshot = { transactions: BitcoinTransaction[]; updated: number };
export interface BackendEvent {
    type: 'start' | 'tick';
    wall: string;
    slide?: string;
    transitions: SlideEvent[];
    commands: Array<{ entry: string; input: unknown }>;
    feeds: { bitcoin?: BitcoinSnapshot };
}
