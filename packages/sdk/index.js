export function defineElement(render) {
    return render;
}
export function h(tag, props, ...children) {
    if (typeof tag === 'function') return tag({ ...props, children });
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
        if (key.startsWith('on') && typeof value === 'function')
            node.addEventListener(key.slice(2).toLowerCase(), value);
        else node.setAttribute(key === 'className' ? 'class' : key, String(value));
    }
    node.append(...children.flat(Infinity).filter((x) => x != null && x !== false));
    return node;
}
// Register synchronously while mounting. The host still owns the wall deadline.
export function waitUntilReady(promise) {
    globalThis.vizzyWaitUntil?.(promise);
    return promise;
}
async function navigate(target) {
    const state = await call('#presentation');
    if (!state.canNavigate) throw Error('Navigation unavailable');
    const i = state.slides.findIndex((s) => s.id === state.active);
    const id = typeof target === 'string' ? target : state.slides[i + target]?.id;
    if (i < 0 || !id || !state.slides.some((s) => s.id === id)) throw Error('Unknown slide');
    return call('#navigate', { id, expected: state.active, sequence: state.sequence });
}
export const presentation = {
    snapshot: () => call('#presentation'),
    async zoomImage(id, zoom) {
        const state = await call('#presentation');
        if (!state.canZoom || !state.images.some((image) => image.id === id))
            throw Error('Image zoom unavailable');
        return call('#zoom', { id, zoom, expected: state.active, sequence: state.sequence });
    },
    next: () => navigate(1),
    previous: () => navigate(-1),
    goTo: (id) => navigate(id),
    onChange: onSlideChange
};
export function dispatch(input, key) {
    if (key !== undefined) return call('#dispatchOnce', { key, value: input });
    return call('#dispatch', input);
}
// Replies are scoped to this iframe's private MessagePort. A local sequence is sufficient
// even when the embedding document does not provide a secure context.
let callSequence = 0;
export function call(name, input) {
    const id = String(++callSequence);
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            cleanup();
            reject(Error('Function timeout'));
        }, 10000);
        function cleanup() {
            clearTimeout(timer);
            globalThis.vizzyPort.removeEventListener('message', receive);
        }
        function receive(event) {
            if (event.data?.id !== id) return;
            cleanup();
            if (event.data.error) reject(Error(event.data.error));
            else resolve(event.data.result);
        }
        globalThis.vizzyPort.addEventListener('message', receive);
        globalThis.vizzyPort.start();
        globalThis.vizzyPort.postMessage({ id, name, input });
    });
}
export function publicState() {
    return call('#public', null);
}

let latestSlide;
const slideListeners = new Set();
let connectedPort;
export function onSlideChange(callback) {
    const port = globalThis.vizzyPort;
    if (port && connectedPort !== port) {
        connectedPort = port;
        port.addEventListener('message', ({ data }) => {
            if (data?.type !== 'slide_change') return;
            const next = data.slide;
            if (
                latestSlide &&
                next.launchId === latestSlide.launchId &&
                next.sequence <= latestSlide.sequence
            )
                return;
            latestSlide = next;
            for (const listener of slideListeners) listener(next);
        });
        port.start();
    }
    latestSlide ??= globalThis.vizzyContext?.slide;
    slideListeners.add(callback);
    if (latestSlide) callback({ ...latestSlide, reason: 'mount', previous: null });
    return () => {
        slideListeners.delete(callback);
    };
}

// Used by the trusted build wrapper. Calls are still checked by the host before commit.
export function bindStorage(run, wall) {
    return async (first, second, records) => {
        const changes = [];
        const store = {
            collection(name, scope = 'project') {
                if (scope !== 'project' && !(wall && scope === 'wall'))
                    throw Error('Unavailable storage scope');
                function get(key) {
                    const record = records.find(
                        (r) => r.scope === scope && r.name === name && r.key === key
                    );
                    return record
                        ? { version: record.version, value: structuredClone(record.value) }
                        : null;
                }
                function change(key, expected, operation) {
                    if ((get(key)?.version ?? null) !== expected) return false;
                    if (changes.some((r) => r.name === name && r.key === key && r.scope === scope))
                        throw Error('Only one change per record per tick');
                    changes.push({ scope, name, key, expected, ...operation });
                    return true;
                }
                return {
                    get,
                    set: (key, value, expected) =>
                        change(key, expected, { value: structuredClone(value) }),
                    delete: (key, expected) => change(key, expected, { remove: true })
                };
            }
        };
        const result = wall
            ? await run(first, { ...second, store })
            : await run({ ...first, store }, second);
        return { result, changes };
    };
}

// Keep the metadata request independent of payload delivery. A frame is
// pinned to one artifact, so concurrent consumers can share a Blob URL.
const urls = new Map();
async function* parts(path, version, variant) {
    for (let index = 0; ; index++) {
        const part = await call('#assetPart', { path, index, version, variant });
        yield Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0));
        if (!part.more) return;
    }
}
function representation(path, version, meta, variant) {
    const key = JSON.stringify([path, version, variant]);
    const chunks = () => parts(path, version, variant);
    // Keep pinned blocks local to this representation. Never expose the cached bytes.
    const cache = new Map();
    let stride = meta.partSize;
    function block(index) {
        let pending = cache.get(index);
        if (pending) cache.delete(index);
        else {
            pending = call('#assetPart', { path, version, variant, index }).then(
                ({ data, more }) => {
                    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
                    const size = stride ?? bytes.length;
                    const remaining = meta.size - index * size;
                    if (
                        !Number.isSafeInteger(size) ||
                        size <= 0 ||
                        size > 1048576 ||
                        bytes.length !== Math.min(size, remaining) ||
                        more !== remaining > size
                    )
                        throw Error('Invalid asset block ' + path);
                    stride = size;
                    return bytes;
                }
            );
            pending.catch(() => {
                if (cache.get(index) === pending) cache.delete(index);
            });
        }
        cache.set(index, pending);
        if (cache.size > 16) cache.delete(cache.keys().next().value);
        return pending;
    }
    async function range(start, end) {
        if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start < 0 ||
            start > end ||
            end > meta.size ||
            end - start > 16777216
        )
            throw RangeError('Invalid asset range');
        const output = new Uint8Array(end - start);
        if (start < end && stride === undefined) await block(0);
        for (let pos = start; pos < end;) {
            const bytes = await block(Math.floor(pos / stride));
            const offset = pos % stride;
            const n = Math.min(bytes.length - offset, end - pos);
            output.set(bytes.subarray(offset, offset + n), pos - start);
            pos += n;
        }
        return output.buffer;
    }
    async function blob() {
        const data = [];
        for await (const chunk of chunks()) data.push(chunk);
        const file = new Blob(data, { type: meta.mimeType });
        if (file.size !== meta.size) throw Error('Incomplete asset ' + path);
        return file;
    }
    function url() {
        if (!urls.has(key)) {
            const pending = blob().then((file) => URL.createObjectURL(file));
            urls.set(key, pending);
            pending.catch(() => {
                if (urls.get(key) === pending) urls.delete(key);
            });
        }
        return urls.get(key);
    }
    function revoke() {
        cache.clear();
        const pending = urls.get(key);
        urls.delete(key);
        pending?.then(
            (value) => URL.revokeObjectURL(value),
            () => {}
        );
    }
    return Object.freeze({
        ...meta,
        url,
        revoke,
        chunks,
        range,
        arrayBuffer: async () => (await blob()).arrayBuffer()
    });
}
export async function asset(path) {
    if (typeof path !== 'string' || !/^(assets|library)\//.test(path))
        throw Error('Use assets/ or library/');
    const { variants: available = [], poster, ...meta } = await call('#assetInfo', { path });
    if (meta.source === 'git') {
        const ext = path.split('.').pop().toLowerCase();
        meta.mimeType =
            {
                json: 'application/json',
                geojson: 'application/geo+json',
                csv: 'text/csv',
                svg: 'image/svg+xml',
                xml: 'application/xml',
                css: 'text/css',
                html: 'text/html'
            }[ext] || 'text/plain';
        if (typeof meta.mimeType !== 'string') meta.mimeType = 'text/plain';
    }
    function displayResource(info, choices, key) {
        const original = representation(path, meta.version, info, key);
        const variants = Object.freeze(
            choices
                .map((v) => representation(path, meta.version, v, v.width))
                .sort((a, b) => a.width - b.width)
        );
        function select(options = {}) {
            if (options.original || !variants.length) return original;
            const width =
                options.width ?? (globalThis.innerWidth || 1) * (globalThis.devicePixelRatio || 1);
            if (!Number.isFinite(width) || width <= 0)
                throw Error('Expected a positive image width');
            return variants.find((v) => v.width >= Math.ceil(width)) ?? variants.at(-1);
        }

        return Object.freeze({
            ...original,
            variants,
            url: async (options) => select(options).url(),
            revoke: () => {
                original.revoke();
                for (const variant of variants) variant.revoke();
            }
        });
    }
    function tileAccess(tiles) {
        function grid(z) {
            if (!Number.isSafeInteger(z) || z < 0 || z > tiles.maxZoom)
                throw RangeError('Invalid zoom');
            const span = tiles.tileSize * 2 ** (tiles.maxZoom - z);
            return { columns: Math.ceil(meta.width / span), rows: Math.ceil(meta.height / span) };
        }
        async function get(z, x, y, { prefetch = false } = {}) {
            const { columns, rows } = grid(z);
            if (
                !Number.isSafeInteger(x) ||
                !Number.isSafeInteger(y) ||
                x < 0 ||
                y < 0 ||
                x >= columns ||
                y >= rows
            )
                throw RangeError('Invalid tile coordinates');
            const { data } = await call('#assetTile', {
                path,
                version: meta.version,
                z,
                x,
                y,
                prefetch
            });
            return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], {
                type: 'image/webp'
            });
        }
        return Object.freeze({ ...tiles, grid, get });
    }
    const original = displayResource(meta, available);
    const preview = poster && displayResource(poster, poster.variants ?? [], 'poster');
    async function text() {
        const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
        let output = '';
        for await (const chunk of original.chunks())
            output += decoder.decode(chunk, { stream: true });
        return output + decoder.decode();
    }
    return Object.freeze({
        ...original,
        path,
        poster: preview,
        ...(meta.tiles ? { tiles: tileAccess(meta.tiles) } : {}),
        ...(meta.width && meta.height ? { aspectRatio: meta.width / meta.height } : {}),
        text,
        json: async () => JSON.parse(await text()),
        revoke: () => {
            original.revoke();
            preview?.revoke();
        }
    });
}
export async function* assetChunks(path) {
    yield* (await asset(path)).chunks();
}

// JSX image helper. Keep the displayed image while a higher resolution loads.
export function Asset({ src, children: _children, ...props }) {
    const img = h('img', props);
    let generation = 0,
        lastWidth = 0;
    const resource = asset(src).then((file) => file.poster ?? file);
    const failed = () => img.dispatchEvent(new Event('error'));
    const observer = new ResizeObserver((entries) => {
        const rect = entries[0].contentRect;
        const transform = new DOMMatrixReadOnly(
            getComputedStyle(img).transform === 'none' ? undefined : getComputedStyle(img).transform
        );
        const width = Math.ceil(
            rect.width * Math.hypot(transform.a, transform.b) * (globalThis.devicePixelRatio || 1)
        );
        if (width <= lastWidth) return;
        lastWidth = width;
        const current = ++generation;
        resource
            .then((file) => file.url({ width }))
            .then((url) => {
                if (current === generation && img.src !== url) img.src = url;
            })
            .catch(failed);
    });
    resource
        .then((file) => {
            if (file.width && file.height && !img.style.aspectRatio)
                img.style.aspectRatio = file.width + ' / ' + file.height;
            if (!img.hasAttribute('width') && !img.style.width) img.style.width = '100%';
            observer.observe(img);
        })
        .catch(failed);
    return img;
}

const clocks = new WeakMap();
function clockFor(port) {
    let clock = clocks.get(port);
    if (!clock) {
        clock = { offset: 0 };
        clocks.set(port, clock);
        port.addEventListener('message', ({ data }) => {
            if (
                (data?.type === 'workspace_clock' || data?.type === 'workspace_public') &&
                Number.isFinite(data.clockOffset)
            )
                clock.offset = data.clockOffset;
        });
        port.start();
        port.postMessage({ type: 'read_clock' });
    }
    return clock;
}
// Hermite-style ease out after a missed target. Distance remains bounded.
export function timelineProgress(at, duration, now = serverNow(), coastMs = 0) {
    if (duration <= 0) return now >= at ? 1 : 0;
    const elapsed = Math.max(0, now - at);
    if (elapsed <= duration || coastMs <= 0) return Math.min(1, elapsed / duration);
    const t = Math.min(1, (elapsed - duration) / coastMs);
    return 1 + (coastMs / duration) * t * (1 - t / 2);
}
export function interpolate(from, to, progress) {
    return from + (to - from) * progress;
}
export function serverNow() {
    const port = globalThis.vizzyPort;
    return Date.now() + (port ? clockFor(port).offset : 0);
}

// Convert a requestAnimationFrame timestamp to the shared server epoch.
export function presentationTime(now, frame, sampled = performance.now()) {
    return now + Math.max(-100, Math.min(0, frame - sampled));
}
let layerPort;
let visibility;
const observers = new Set();
export function onVisibilityChange(callback) {
    const port = globalThis.vizzyPort;
    if (port && port !== layerPort) {
        layerPort = port;
        visibility = globalThis.vizzyContext?.visibility;
        port.addEventListener('message', ({ data }) => {
            if (data?.type !== 'layer_window') return;
            visibility = data.state;
            for (const observer of observers) observer(visibility);
        });
        port.start();
    }
    observers.add(callback);
    callback(visibility ?? { phase: 'active' });
    return () => {
        observers.delete(callback);
    };
}
export function onPresentationFrame(render) {
    let active = true;
    let paused = false;
    let id;
    const draw = (frame) => {
        if (!active) return;
        render(presentationTime(serverNow(), frame));
        if (active && !paused) id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
    const stop = onVisibilityChange(({ phase }) => {
        const next = phase === 'suspended';
        if (next === paused) return;
        paused = next;
        if (paused) cancelAnimationFrame(id);
        else if (active) id = requestAnimationFrame(draw);
    });
    return () => {
        active = false;
        stop();
        cancelAnimationFrame(id);
    };
}

export function subscribe(field, listener) {
    const port = globalThis.vizzyPort;
    const clock = clockFor(port);
    let previous,
        generation,
        sequence = -1;
    function receive({ data }) {
        if (
            data?.type !== 'workspace_public' ||
            (generation === data.generation && sequence >= data.sequence)
        )
            return;
        const value =
            field === '*'
                ? data.value
                : Object.hasOwn(data.value ?? {}, field)
                  ? data.value[field]
                  : null;
        const encoded = JSON.stringify(value);
        sequence = data.sequence;
        if (generation === data.generation && encoded === previous) return;
        generation = data.generation;
        previous = encoded;
        listener(value, {
            generation,
            sequence,
            updated: data.updated,
            clockOffset: clock.offset
        });
    }
    port.addEventListener('message', receive);
    port.start();
    subscriptions++;
    port.postMessage({ type: 'follow_public' });
    let active = true;
    return () => {
        if (!active) return;
        active = false;
        port.removeEventListener('message', receive);
        if (!--subscriptions) port.postMessage({ type: 'unfollow_public' });
    };
}
let subscriptions = 0;

export function subscribeEvents(field, listener) {
    let generation, sequence;
    return subscribe(field, (events, info) => {
        if (generation !== info.generation) {
            generation = info.generation;
            sequence = undefined;
        }
        if (!Array.isArray(events)) return;
        for (const event of events) {
            if (
                !Number.isSafeInteger(event?.sequence) ||
                (sequence !== undefined && event.sequence <= sequence)
            )
                continue;
            const gap = sequence !== undefined && event.sequence > sequence + 1;
            sequence = event.sequence;
            listener(event.value, { ...info, eventSequence: sequence, gap });
        }
    });
}

export function subscribeCue(field, listener) {
    let timer;
    const stop = subscribe(field, (cue, info) => {
        clearTimeout(timer);
        if (!Number.isFinite(cue?.effectiveAt)) return;
        const fire = () => {
            const remaining = cue.effectiveAt - serverNow();
            if (remaining > 0) timer = setTimeout(fire, Math.min(remaining, 250));
            else listener(cue.value, { ...info, effectiveAt: cue.effectiveAt, lateBy: -remaining });
        };
        fire();
    });
    return () => {
        clearTimeout(timer);
        stop();
    };
}
