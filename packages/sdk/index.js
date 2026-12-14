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

export async function* assetChunks(path) {
    for (let index = 0; ; index++) {
        const part = await call('#assetPart', { path, index });
        yield Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0));
        if (!part.more) return;
    }
}
export async function asset(path) {
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    let text = '';
    for await (const chunk of assetChunks(path)) text += decoder.decode(chunk, { stream: true });
    return text + decoder.decode();
}

export function subscribe(field, listener) {
    const port = globalThis.vizzyPort;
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
            clockOffset: data.clockOffset ?? 0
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
            const remaining = cue.effectiveAt - Date.now() - info.clockOffset;
            if (remaining > 0) timer = setTimeout(fire, Math.min(remaining, 2147483647));
            else listener(cue.value, { ...info, effectiveAt: cue.effectiveAt, lateBy: -remaining });
        };
        fire();
    });
    return () => {
        clearTimeout(timer);
        stop();
    };
}
