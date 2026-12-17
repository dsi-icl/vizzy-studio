import { workspaceUrl } from './workspaceClient';

export type DraftHeader = {
    v: 3;
    scope: string;
    key: string;
    generation: number;
    updated: number;
    expires: number;
    iv: Uint8Array<ArrayBuffer>;
};
export type SealedDraft = DraftHeader & { ciphertext: ArrayBuffer };
const encoder = new TextEncoder();
function parameters(row: DraftHeader) {
    return {
        name: 'AES-GCM',
        iv: row.iv,
        additionalData: encoder.encode(
            JSON.stringify([
                'vizzy-code-recovery',
                row.v,
                row.scope,
                row.key,
                row.generation,
                row.updated,
                row.expires
            ])
        )
    };
}

// One instance per mounted Code editor. Keys never enter the query cache or IndexedDB.
export class DraftVault {
    private keys = new Map<number, CryptoKey>();
    private binding = '';
    private expires = 0;
    private closed = false;
    private pending?: Promise<void>;
    private timer?: ReturnType<typeof setTimeout>;
    private readonly abort = new AbortController();
    generation = 0;
    constructor(
        private readonly id: string,
        readonly scope: string,
        private readonly lock: () => void,
        private readonly request: (url: string, options: RequestInit) => Promise<Response> = (
            url,
            options
        ) => fetch(url, options)
    ) {}
    close() {
        this.closed = true;
        this.keys.clear();
        this.abort.abort();
        clearTimeout(this.timer);
    }
    private revoke() {
        if (!this.closed) {
            this.close();
            this.lock();
        }
    }
    refresh() {
        if (this.pending) return this.pending;
        this.pending = this.load().finally(() => {
            this.pending = undefined;
        });
        return this.pending;
    }
    private async load() {
        if (this.closed || !crypto.subtle) throw Error('Recovery unavailable');
        const response = await this.request(workspaceUrl(this.id) + 'recovery-key', {
            method: 'POST',
            mode: 'same-origin',
            credentials: 'same-origin',
            cache: 'no-store',
            redirect: 'error',
            signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(8000)]),
            headers: {
                'x-vizzy-workspace': '1',
                'x-vizzy-scope': this.scope,
                'x-vizzy-binding': this.binding,
                'x-vizzy-generation': String(this.generation)
            }
        });
        const binding = response.headers.get('x-vizzy-binding');
        const expires = Number(response.headers.get('x-vizzy-expiry'));
        const generation = Number(response.headers.get('x-vizzy-generation'));
        if (!response.ok) {
            if ([401, 403, 404].includes(response.status)) this.revoke();
            throw Error('Recovery unavailable');
        }
        if (
            !binding ||
            (this.binding && this.binding !== binding) ||
            !Number.isSafeInteger(expires) ||
            expires <= Date.now() ||
            !Number.isSafeInteger(generation) ||
            generation < 1 ||
            (response.status === 204 && !this.keys.has(generation)) ||
            generation < this.generation
        ) {
            this.revoke();
            throw Error('Invalid recovery session');
        }
        if (response.status !== 204) {
            const bytes = new Uint8Array(await response.arrayBuffer());
            const next = new Map<number, CryptoKey>();
            try {
                if (bytes.length !== 32 && bytes.length !== 64) throw Error('Invalid recovery key');
                for (let i = 0; i < bytes.length; i += 32) {
                    next.set(
                        generation - i / 32,
                        await crypto.subtle.importKey(
                            'raw',
                            bytes.subarray(i, i + 32),
                            'AES-GCM',
                            false,
                            i ? ['decrypt'] : ['encrypt', 'decrypt']
                        )
                    );
                }
            } finally {
                bytes.fill(0);
            }
            if (this.closed) return;
            this.keys = next;
            this.generation = generation;
        }
        if (this.closed) return;
        this.binding = binding;
        // Leave seven days to recover offline writes within the eight-day rotation grace period.
        this.expires = Math.min(expires, Date.now() + 86400000);
        clearTimeout(this.timer);
        const expire = () => {
            const delay = this.expires - Date.now();
            if (delay <= 0) this.revoke();
            else this.timer = setTimeout(expire, Math.min(delay, 2147483647));
        };
        expire();
    }
    get available() {
        return !this.closed && this.expires > Date.now() && this.keys.has(this.generation);
    }
    private key(scope: string, generation: number) {
        const key = this.keys.get(generation);
        if (!this.available || this.scope !== scope || !key) throw Error('Draft locked');
        return key;
    }
    async seal(
        header: Pick<DraftHeader, 'scope' | 'key' | 'updated' | 'expires'>,
        value: unknown
    ): Promise<SealedDraft> {
        if (!this.generation) await this.pending;
        const row: DraftHeader = {
            key: header.key,
            scope: header.scope,
            expires: header.expires,
            updated: header.updated,
            v: 3,
            generation: this.generation,
            iv: crypto.getRandomValues(new Uint8Array(12))
        };
        const ciphertext = await crypto.subtle.encrypt(
            parameters(row),
            this.key(row.scope, row.generation),
            encoder.encode(JSON.stringify(value))
        );
        return { ...row, ciphertext };
    }
    async open(row: SealedDraft) {
        if (row.v !== 3 || row.expires <= Date.now()) throw Error('Expired draft');
        const bytes = await crypto.subtle.decrypt(
            parameters(row),
            this.key(row.scope, row.generation),
            row.ciphertext
        );
        if (!this.available) throw Error('Draft locked');
        return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    }
}
