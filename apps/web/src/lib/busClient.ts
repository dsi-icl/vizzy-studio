'use client';

import { buildInfo } from './buildInfo';
import { getOrCreateDeviceIdentity, type DeviceIdentity } from './deviceIdentity';
import { type ConnectionStatus, ReconnectingWebSocket } from './reconnectingWs';
import { getWebSocketUrl } from './runtimeUrl';
import { readyFrame } from './studioWire';
import type { GSMessage } from './types';
import { acceptSnapshot, clearSnapshot, type Snapshot } from './workspaceSnapshots';

type HelloMessage = Extract<GSMessage, { type: 'hello' }>;
type ServerHelloMessage = Extract<GSMessage, { type: 'server_hello' }>;
type HelloChallengeMessage = Extract<GSMessage, { type: 'hello_challenge' }>;
type HelloAuthMessage = Extract<GSMessage, { type: 'hello_auth' }>;

type BusClientAuth =
    | {
          kind: 'none';
      }
    | {
          kind: 'editor';
      }
    | {
          kind: 'wall';
          wallId: string;
          col: number;
          row: number;
      }
    | {
          kind: 'controller';
          wallId: string;
          portalToken?: string | null;
      }
    | {
          kind: 'gallery';
          wallId?: string;
      };

interface BusClientOptions {
    onOpen?: () => void | Promise<void>;
    onMessage?: (event: MessageEvent) => void;
    auth?: BusClientAuth;
}
type ReadyCallback = () => void;

let versionReloadTriggered = false;

function normalizeVersion(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const normalized = value.trim();
    return normalized.length > 0 ? normalized : null;
}

function checkForVersionMismatch(message: Pick<ServerHelloMessage, 'commit' | 'builtAt'>): boolean {
    if (versionReloadTriggered) return true;

    const localCommit = normalizeVersion(buildInfo.commitSha);
    const localBuiltAt = normalizeVersion(buildInfo.builtAt);
    if (!localCommit && !localBuiltAt) return false;
    const serverCommit = normalizeVersion(message.commit);
    const serverBuiltAt = normalizeVersion(message.builtAt);
    const commitMismatch = Boolean(localCommit && serverCommit && localCommit !== serverCommit);
    const builtAtMismatch =
        !commitMismatch && Boolean(localBuiltAt && serverBuiltAt && localBuiltAt !== serverBuiltAt);
    const mismatch = commitMismatch || builtAtMismatch;
    if (mismatch) {
        versionReloadTriggered = true;
        console.warn('[BusClient] Detected server/client version mismatch; reloading page', {
            local: { commit: localCommit, builtAt: localBuiltAt },
            server: { commit: serverCommit, builtAt: serverBuiltAt }
        });
        window.location.reload();
    }
    return mismatch;
}

const getVizzyBusUrl = (): string => {
    return getWebSocketUrl('/bus');
};

export class BusClient {
    private rws: ReconnectingWebSocket;
    private opts: BusClientOptions;
    private pendingDeviceIdentity: DeviceIdentity | null = null;
    private isAuthenticated = true;
    private isReady = false;
    private readyCallbacks = new Set<ReadyCallback>();

    constructor(options: BusClientOptions) {
        this.opts = options;

        this.rws = new ReconnectingWebSocket(getVizzyBusUrl(), {
            binaryType: 'arraybuffer',
            onOpen: () => {
                clearSnapshot(this);
                void this.handleOpen();
            },
            onMessage: (event) => {
                if (this.handleAuthMessage(event)) return;
                this.opts.onMessage?.(event);
            }
        });
    }

    public get ws(): WebSocket {
        return this.rws.ws;
    }

    public get status(): ConnectionStatus {
        return this.rws.status;
    }

    public get ready(): boolean {
        return this.isReady;
    }

    public onSocketStateChange(cb: (status: ConnectionStatus) => void): () => void {
        return this.rws.onSocketStateChange(cb);
    }

    public onReady(cb: ReadyCallback): () => void {
        this.readyCallbacks.add(cb);
        if (this.isReady) cb();
        return () => {
            this.readyCallbacks.delete(cb);
        };
    }

    public destroy() {
        clearSnapshot(this);
        this.readyCallbacks.clear();
        this.rws.destroy();
    }

    /** Returns whether the message was actually handed to the socket. */
    public sendRaw(data: string | Blob | BufferSource): boolean {
        if (!this.isAuthenticated) return false;
        if (this.rws.status !== 'connected' || this.ws.readyState !== WebSocket.OPEN) return false;
        this.rws.send(data);
        return true;
    }

    public sendJSON(data: GSMessage): boolean {
        return this.sendRaw(JSON.stringify(data));
    }

    /**
     * Resolve once the socket is ready, or false if it is not within the
     * timeout. Lets a caller that needs delivery wait for a reconnect instead
     * of dropping the message and discovering it later by timeout.
     */
    public waitUntilReady(timeoutMs = 10_000): Promise<boolean> {
        if (this.isReady) return Promise.resolve(true);

        return new Promise((resolve) => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | null = null;
            let unsubscribe: (() => void) | null = null;

            const finish = (ready: boolean) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                // onReady fires synchronously when already ready, so this can
                // run before the subscription is assigned. Unsubscribing is
                // then left to the assignment below.
                unsubscribe?.();
                resolve(ready);
            };

            const dispose = this.onReady(() => finish(true));
            if (settled) dispose();
            else unsubscribe = dispose;

            timer = setTimeout(() => finish(false), timeoutMs);
        });
    }

    private async handleOpen() {
        const auth = this.opts.auth ?? { kind: 'none' };
        this.isAuthenticated = auth.kind === 'none';
        this.isReady = false;
        await this.opts.onOpen?.();

        let deviceIdentity: DeviceIdentity | null = null;
        const mayNneedDeviceIdentity =
            auth.kind === 'wall' || auth.kind === 'controller' || auth.kind === 'gallery';
        if (mayNneedDeviceIdentity) {
            try {
                deviceIdentity = await getOrCreateDeviceIdentity(auth.kind);
            } catch (error) {
                console.warn(
                    '[BusClient] Device identity unavailable, continuing without device key',
                    error
                );
            }
        }
        this.pendingDeviceIdentity = deviceIdentity;

        const hello = this.buildHelloForAuth(auth, deviceIdentity?.publicKey);
        if (hello) {
            this.rws.send(JSON.stringify(hello));
        }
    }

    private buildHelloForAuth(
        auth: BusClientAuth,
        devicePublicKey: string | undefined
    ): HelloMessage | null {
        if (auth.kind === 'none') return null;

        if (auth.kind === 'editor') {
            return {
                type: 'hello',
                specimen: 'editor'
            };
        }

        if (auth.kind === 'wall') {
            return {
                type: 'hello',
                specimen: 'wall',
                wallId: auth.wallId,
                col: auth.col,
                row: auth.row,
                ...(devicePublicKey ? { devicePublicKey } : {})
            };
        }

        if (auth.kind === 'controller') {
            return {
                type: 'hello',
                specimen: 'controller',
                wallId: auth.wallId,
                ...(devicePublicKey ? { devicePublicKey } : {})
            };
        }

        return {
            type: 'hello',
            specimen: 'gallery',
            ...(auth.wallId ? { wallId: auth.wallId } : {}),
            ...(devicePublicKey ? { devicePublicKey } : {})
        };
    }

    private handleAuthMessage(event: MessageEvent): boolean {
        if (typeof event.data !== 'string') return false;

        let parsed:
            | { type: 'studio_source'; source: string }
            | GSMessage
            | Snapshot
            | { type: 'studio_activate'; id: string; at: number }
            | { type: 'studio_install'; wall: string; build: { id: string } };
        try {
            parsed = JSON.parse(event.data) as typeof parsed;
        } catch {
            return false;
        }

        if (parsed.type === 'studio_source') {
            window.dispatchEvent(new CustomEvent('vizzy:source', { detail: parsed.source }));
            return true;
        }
        if (parsed.type === 'studio_activate') {
            window.dispatchEvent(new CustomEvent('vizzy:activate', { detail: parsed }));
            return true;
        }
        if (parsed.type === 'studio_install') {
            const auth = this.opts.auth;
            if (
                auth?.kind === 'editor' ||
                (auth?.kind === 'gallery' && auth.wallId === parsed.wall)
            ) {
                window.dispatchEvent(
                    new CustomEvent('vizzy:install', {
                        detail: { ...parsed, register: () => () => {} }
                    })
                );
                return true;
            }
            if (
                (auth?.kind === 'wall' || auth?.kind === 'controller') &&
                (!auth.wallId || auth.wallId === parsed.wall)
            ) {
                const id = parsed.build.id;
                let count = 1;
                const done = () => {
                    if (--count === 0) this.sendRaw(readyFrame(id));
                };
                const register = () => {
                    count++;
                    let ready = false;
                    return () => {
                        if (!ready) {
                            ready = true;
                            done();
                        }
                    };
                };
                window.dispatchEvent(
                    new CustomEvent('vizzy:install', { detail: { ...parsed, register } })
                );
                done();
            }
            return true;
        }
        if (parsed.type === 'workspace_public') {
            const auth = this.opts.auth;
            if (auth?.kind === 'editor') {
                acceptSnapshot(this, parsed);
                return true;
            }
            if (
                (auth?.kind === 'wall' ||
                    auth?.kind === 'controller' ||
                    (auth?.kind === 'gallery' && auth.wallId === parsed.wall)) &&
                (!auth.wallId || auth.wallId === parsed.wall)
            )
                acceptSnapshot(this, parsed);
            return true;
        }
        if (parsed.type === 'hello_challenge') {
            void this.respondToHelloChallenge(parsed);
            return true;
        }

        if (parsed.type === 'server_hello') {
            const hasVersionMismatch = checkForVersionMismatch(parsed);
            if (hasVersionMismatch) {
                this.isAuthenticated = false;
                this.isReady = false;
            }
            return true;
        }

        if (parsed.type === 'hello_authenticated') {
            this.isAuthenticated = true;
            this.isReady = true;
            for (const cb of this.readyCallbacks) cb();
            return true;
        }

        return false;
    }

    private async respondToHelloChallenge(challenge: HelloChallengeMessage) {
        const auth = this.opts.auth ?? { kind: 'none' };
        if (auth.kind === 'none' || this.rws.status !== 'connected') return;

        const proof = await this.buildHelloProof(challenge, auth);
        if (!proof) return;

        const payload: HelloAuthMessage = {
            type: 'hello_auth',
            proof
        };
        this.rws.send(JSON.stringify(payload));
    }

    private async buildHelloProof(
        challenge: HelloChallengeMessage,
        auth: BusClientAuth
    ): Promise<HelloAuthMessage['proof'] | null> {
        const proof: HelloAuthMessage['proof'] = {};

        const identity =
            this.pendingDeviceIdentity ??
            (auth.kind === 'wall' || auth.kind === 'controller' || auth.kind === 'gallery'
                ? await getOrCreateDeviceIdentity(auth.kind)
                : null);
        if (identity) {
            try {
                proof.signature = await identity.signPayload(challenge.nonce);
            } catch (error) {
                console.warn('[BusClient] Failed to sign hello challenge', error);
            }
        }

        if (
            auth.kind === 'controller' &&
            typeof auth.portalToken === 'string' &&
            auth.portalToken.trim().length > 0
        ) {
            proof.portalToken = auth.portalToken;
        }

        if (!proof.signature && !proof.portalToken) {
            return null;
        }

        return proof;
    }
}
