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
export function dispatch(input) {
    return call('#dispatch', input);
}
export function call(name, input) {
    const id = crypto.randomUUID();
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
