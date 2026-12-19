import type { Awareness } from 'y-protocols/awareness';

import { BusClient } from './busClient';
import { getDeterministicCursorColor } from './cursorColor';
import type { EditorEngine } from './editorEngine';
import { editFrame } from './studioWire';
import { workspace, type Tree } from './workspaceClient';
import { acceptSnapshot, clearSnapshot } from './workspaceSnapshots';

function encode(bytes: Uint8Array) {
    let str = '';
    for (let i = 0; i < bytes.length; i += 8192)
        str += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(str);
}
type Result = Parameters<EditorEngine['onBindOverride']>[0];
export type Session = {
    layout: import('@repo/db/schema').StageLayout;
    commit: string;
    slide: string;
    stage: string;
    name: string;
    entries: string[];
    program?: import('./types').SlideProgram;
    walls: string[];
};
export type Collaborator = {
    peer: string;
    user: string;
    name: string;
    path: string;
    seed: string;
    cursor: unknown;
    seen: number;
};
export class StudioLink {
    readonly bus: BusClient;
    private scope?: Session;
    private requestId: string | null = null;
    private results = new Set<Result>();
    private pending = new Map<string, (value: Tree | undefined, status: number) => void>();
    private pulse: ReturnType<typeof setInterval>;
    private remote = new Map<string, Collaborator>();
    private awareness?: Awareness;
    private seed = '';
    private path = '';
    private cursorTimer?: ReturnType<typeof setTimeout>;
    private nextPeer = 0;
    private roster = '';
    private identity = new Map<string, number>();
    onProgress?: (progress: {
        wall: string;
        at: number;
        ready: number;
        total: number;
        done: boolean;
    }) => void;
    private onPreview?: () => void;
    watchPreview(listener: () => void) {
        this.onPreview = listener;
        return () => {
            if (this.onPreview === listener) this.onPreview = undefined;
        };
    }
    onChange?: () => void;
    onSessions?: () => void;
    onPeers?: (list: Collaborator[]) => void;
    onDocument?: () => void;
    constructor(readonly source: string) {
        this.bus = new BusClient({
            auth: { kind: 'editor' },
            onMessage: (e) => {
                if (typeof e.data !== 'string') return;
                const data = JSON.parse(e.data);
                if (data.type === 'studio_public' && data.source === source)
                    acceptSnapshot(this.bus, {
                        ...data.data,
                        project: source,
                        commit: data.data.generation,
                        wall: '@studio',
                        type: 'workspace_public'
                    });
                if (data.type === 'studio_reply')
                    this.pending.get(data.request)?.(data.result, data.status);
                if (data.type === 'bind_override_pending') this.results.forEach((fn) => fn(data));
                if (data.type === 'bind_override_result') {
                    this.results.forEach((fn) => fn(data));
                    this.onSessions?.();
                }
                if (data.type === 'wall_binding_status') this.onSessions?.();
                if (data.type !== 'studio' || data.source !== source) return;
                const ev = data.event;
                if (ev.type === 'preview') this.onPreview?.();
                if (ev.type === 'progress') this.onProgress?.(ev);
                if (ev.type === 'change') {
                    if (!ev.path || ev.path === this.path) this.onDocument?.();
                    this.onChange?.();
                }
                if (ev.type === 'cursor') {
                    this.remote.set(ev.peer, { ...ev, seen: Date.now() });
                    this.renderPresence();
                }
            }
        });
        this.bus.onReady(() => {
            this.join();
            this.broadcast();
            this.onSessions?.();
            this.onDocument?.();
            this.onChange?.();
            this.onPreview?.();
        });
        this.pulse = setInterval(() => {
            this.broadcast();
            this.renderPresence();
        }, 3000);
    }
    private join() {
        if (this.scope)
            this.bus.sendJSON({
                type: 'switch_scope',
                projectId: this.source.split(':')[0],
                commitId: this.scope.commit,
                slideId: this.scope.slide
            });
    }
    select(next?: Session) {
        if (this.scope?.commit === next?.commit && this.scope?.slide === next?.slide) {
            this.scope = next;
            return;
        }
        this.scope = next;
        if (this.bus.ready) this.join();
    }
    bindWall(wallId: string, projectId: string, commitId: string, slideId: string) {
        const requestId = crypto.randomUUID();
        this.requestId = requestId;
        this.bus.sendJSON({
            type: 'request_bind_wall',
            requestId,
            wallId,
            projectId,
            commitId,
            slideId
        });
    }
    unbindWall(wallId?: string) {
        if (wallId && this.scope?.walls.includes(wallId))
            this.bus.sendJSON({ type: 'unbind_wall', wallId });
    }
    getLastBindRequestId() {
        return this.requestId;
    }
    withdrawBindRequest(requestId: string, wallId: string) {
        this.bus.sendJSON({ type: 'withdraw_bind_request', requestId, wallId });
    }
    onBindOverride(cb: Result) {
        this.results.add(cb);
        return () => {
            this.results.delete(cb);
        };
    }
    private send(payload: object) {
        return (
            this.bus.ready &&
            this.bus.sendRaw(
                JSON.stringify({
                    type: 'studio',
                    source: this.source,
                    path: this.path,
                    seed: this.seed,
                    ...payload
                })
            )
        );
    }
    private broadcast = () => {
        this.send({ cursor: this.awareness?.getLocalState()?.cursor ?? null });
    };
    private cursor = (_: unknown, origin: unknown) => {
        if (origin === 'peer') return;
        if (!this.cursorTimer)
            this.cursorTimer = setTimeout(() => {
                this.cursorTimer = undefined;
                this.broadcast();
            }, 95);
    };
    attach(path: string, seed: string, awareness: Awareness) {
        this.path = path;
        this.seed = seed;
        this.awareness = awareness;
        awareness.on('change', this.cursor);
        this.broadcast();
        this.renderPresence();
        return () => {
            awareness.off('change', this.cursor);
            this.awareness = undefined;
            this.path = '';
            this.seed = '';
            this.broadcast();
        };
    }
    private renderPresence() {
        const a = this.awareness;
        for (const [key, p] of this.remote) {
            let n = this.identity.get(key);
            if (!n) {
                n = --this.nextPeer;
                this.identity.set(key, n);
            }
            const expired = Date.now() - p.seen > 8500;
            if (expired) {
                this.remote.delete(key);
                this.identity.delete(key);
            }
            if (!a) continue;
            const had = a.states.has(n);
            if (!expired && p.path === this.path && p.seed === this.seed && p.cursor) {
                a.states.set(n, {
                    user: { name: p.name, color: getDeterministicCursorColor(p.user) },
                    cursor: p.cursor
                });
                a.emit('change', [
                    { added: had ? [] : [n], updated: had ? [n] : [], removed: [] },
                    'peer'
                ]);
            } else if (had) {
                a.states.delete(n);
                a.emit('change', [{ added: [], updated: [], removed: [n] }, 'peer']);
            }
        }
        const people = [...this.remote.values()];
        const roster = JSON.stringify(people.map((p) => [p.peer, p.user, p.name, p.path]));
        if (roster !== this.roster) {
            this.roster = roster;
            this.onPeers?.(people);
        }
    }
    save(path: string, version: number, update: Uint8Array) {
        if (!this.bus.ready || this.path !== path || update.length > 48000)
            return workspace<Tree>(this.source, 'files/' + path, 'POST', {
                version,
                update: encode(update)
            });
        return new Promise<Tree>((resolve, reject) => {
            const request = crypto.randomUUID();
            const timer = setTimeout(() => {
                this.pending.delete(request);
                reject(Error('Connection interrupted'));
            }, 4000);
            this.pending.set(request, (value, status) => {
                clearTimeout(timer);
                this.pending.delete(request);
                if (status === 200 && value) resolve(value);
                else reject(Object.assign(Error('Save failed'), { status }));
            });
            this.bus.sendRaw(editFrame(this.source, path, version, request, update));
        });
    }
    destroy() {
        clearInterval(this.pulse);
        clearTimeout(this.cursorTimer);
        clearSnapshot(this.bus);
        this.bus.destroy();
        for (const done of this.pending.values()) done(undefined, 503);
    }
}
