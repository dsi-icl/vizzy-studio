const el = (id) => document.getElementById(id);
const ports = [];
function log(value) {
    el('log').textContent = (value + '\n' + el('log').textContent).slice(0, 4096);
}
const url = (path) => new URL(path, import.meta.url);
const previewId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
        v.toString(16).padStart(2, '0')
    ).join('');
const query = new URLSearchParams(location.search);
// Studio opens the shell on explicit request and shares only its selected
// media. No Vizzy session, Git password or file-system path enters the frame.
const studio = query.get('vizzyStudio');
const libraryPort = new Promise((resolve) => {
    if (!studio || !window.opener || !/^https?:$/.test(new URL(studio).protocol)) return;
    const openedBy = window.opener;
    function connect(event) {
        if (
            event.origin !== studio ||
            event.source !== openedBy ||
            event.data !== 'vizzy-library' ||
            !event.ports[0]
        )
            return;
        window.removeEventListener('message', connect);
        const port = event.ports[0];
        port.start();
        resolve(port);
        log('Studio library connected');
    }
    window.addEventListener('message', connect);
    openedBy.postMessage('vizzy-library-ready', studio);
});
const mediaCache = new Map();
async function libraryRequest(name, input) {
    if (!studio)
        throw Error('Open the local preview from Studio → Code → Assets to use library media');
    const key = JSON.stringify([name, input]);
    if (mediaCache.has(key)) return mediaCache.get(key);
    const request = new Promise((resolve, reject) => {
        const id = previewId();
        let channel;
        function close() {
            clearTimeout(timer);
            channel?.removeEventListener('message', receive);
        }
        function receive({ data }) {
            if (data?.id !== id) return;
            close();
            if (data.error) reject(Error(data.error));
            else resolve(data.result);
        }
        const timer = setTimeout(() => {
            close();
            reject(Error('Reconnect to the Studio library'));
        }, 9000);
        libraryPort.then((port) => {
            channel = port;
            port.addEventListener('message', receive);
            port.postMessage({ id, name, input });
        });
    });
    if (mediaCache.size >= 24) mediaCache.delete(mediaCache.keys().next().value);
    mediaCache.set(key, request);
    request.catch(() => mediaCache.delete(key));
    return request;
}
const wallId = query.get('w')?.trim() || 'preview';
const device = location.pathname.replace(/\/$/, '').split('/').pop();
const wallOnly = device === 'wall',
    phoneOnly = device === 'controller',
    standalone = wallOnly || phoneOnly;
if (standalone) document.body.classList.add('device');
const session = url('session?w=' + encodeURIComponent(wallId));
async function read(path) {
    const res = await fetch(url(path));
    const value = await res.text();
    if (!res.ok) throw Error(value || 'Preview resource unavailable');
    return value;
}
async function state() {
    const res = await fetch(session);
    if (!res.ok) throw Error('Preview wall unavailable');
    return res.json();
}
let mutations = Promise.resolve();
function update(change) {
    const version = mode.version;
    const task = mutations.then(async () => {
        for (let attempt = 0; attempt < 8; attempt++) {
            const current = await state();
            if (version !== mode.version) throw Error('Preview restarted');
            const value = await change(current);
            if (value === unchanged) return current;
            const res = await fetch(session, {
                method: 'POST',
                headers: { 'x-vizzy-preview': '1', 'content-type': 'application/json' },
                body: JSON.stringify({ ...current, version })
            });
            if (res.status === 409) continue;
            if (!res.ok) throw Error('Could not save preview state (' + res.status + ')');
            const saved = await res.json();
            reflect(saved);
            return saved;
        }
        throw Error('Wall state changed during update');
    });
    mutations = task.catch(() => {});
    return task;
}
const unchanged = Symbol();
function nextSlide(prior) {
    const sequence = (prior?.sequence ?? 0) + 1;
    const number = Number(prior?.current?.id?.split('-')[1] ?? 0) + 1;
    return {
        previous: prior?.current ?? null,
        current: { id: 'slide-' + number, cue: 'Slide ' + number, parameters: {} },
        sequence,
        launchId: prior?.launchId ?? previewId(),
        effectiveAt: Date.now(),
        reason: prior ? 'navigate' : 'mount'
    };
}
let slide,
    service,
    simulate,
    backend,
    active,
    controller,
    feedOverride,
    loaded = false;
const following = new WeakSet();
let localSequence = 0;
function publish(port, snapshot) {
    if (!following.has(port)) return;
    const value = simulate
        ? (snapshot.checkpoint?.state?.public ?? null)
        : JSON.parse(el('state').value);
    port.postMessage({
        type: 'workspace_public',
        value,
        generation: snapshot.slide?.launchId ?? wallId,
        sequence: simulate ? snapshot.revision : ++localSequence,
        updated: Date.now()
    });
}
el('state').onchange = () => {
    if (!simulate)
        void state()
            .then(reflect)
            .catch((e) => log(e.message));
};
function reflect(snapshot) {
    for (const port of ports) publish(port, snapshot);
    if (!snapshot.slide) return;
    if (slide?.launchId !== snapshot.slide.launchId || slide.sequence < snapshot.slide.sequence) {
        slide = snapshot.slide;
        for (const port of ports) port.postMessage({ type: 'slide_change', slide });
    }
    if (simulate)
        el('state').value = JSON.stringify(snapshot.checkpoint?.state?.public ?? null, null, 2);
}
async function operate(op, ...args) {
    let result;
    await update(async (current) => {
        const reply = await service.run(current.checkpoint, op, ...args);
        result = reply.result;
        if (op === 'call') return unchanged;
        current.checkpoint = reply.checkpoint;
    });
    return result;
}
let mode = await (await fetch(url('mode'))).json();
function startService(code) {
    return new Promise((resolve, reject) => {
        const frame = document.createElement('iframe');
        frame.hidden = true;
        frame.sandbox = 'allow-scripts';
        frame.src = url('frame');
        const { port1, port2 } = new MessageChannel();
        const pending = new Map();
        const timeout = setTimeout(() => reject(Error('Backend startup timed out')), 5000);
        service = {
            close() {
                frame.remove();
                port1.close();
            },
            run(checkpoint, op, ...args) {
                return new Promise((done, fail) => {
                    const id = previewId();
                    const timer = setTimeout(() => {
                        pending.delete(id);
                        fail(Error('Local call timed out'));
                    }, 5000);
                    pending.set(id, (data) => {
                        clearTimeout(timer);
                        if (data.error) fail(Error(data.error));
                        else done(data);
                    });
                    port1.postMessage({ id, op, args, checkpoint, wall: wallId });
                });
            }
        };
        port1.onmessage = ({ data }) => {
            if (data.log) return log(data.log);
            if (data.ready) {
                clearTimeout(timeout);
                el('tasks').replaceChildren();
                for (const name of data.tasks) {
                    const button = document.createElement('button');
                    button.textContent = 'Run ' + name;
                    button.onclick = () =>
                        operate('task', name)
                            .then((value) => log(name + ' ' + JSON.stringify(value)))
                            .catch((e) => log(e.message));
                    el('tasks').append(button);
                }
                resolve();
                return;
            }

            pending.get(data.id)?.(data);
            pending.delete(data.id);
        };
        frame.onload = () => frame.contentWindow.postMessage({ code }, '*', [port2]);
        document.body.append(frame);
    });
}

el('replay').onclick = async () => {
    try {
        const samples = JSON.parse(el('feeds').value);
        if (!samples || Array.isArray(samples) || typeof samples !== 'object')
            throw Error('Expected named arrays of JSON messages');
        const next = Object.create(null);
        for (const [name, values] of Object.entries(samples)) {
            if (!Array.isArray(values)) throw Error('Expected a list for ' + name);
            const messages = values
                .map((data, i) => ({ sequence: i + 1, data }))
                .reverse()
                .slice(0, 64);
            const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
            if (messages.some((m) => size(m) > 16384)) throw Error('Oversized message');
            while (size(messages) > 24576) messages.pop();
            next[name] = { messages, updated: Date.now() };
        }
        feedOverride = next;
        try {
            await tick();
        } finally {
            feedOverride = undefined;
        }
        log('Replayed ' + Object.keys(next).join(', '));
    } catch (e) {
        log(e.message);
    }
};
async function tick(commands = [], navigate = false, receipt) {
    await update(async (current) => {
        if (receipt) {
            const seen = current.receipts?.find((item) => item.key === receipt.key);
            if (seen) {
                if (seen.value !== receipt.value)
                    throw Error('Command key reused with different input');
                return unchanged;
            }
            current.receipts = [...(current.receipts ?? []), receipt].slice(-128);
        }
        if (navigate) current.slide = nextSlide(current.slide);
        if (feedOverride) current.feeds = feedOverride;
        if (simulate) await advance(current, commands, navigate);
    });
}
async function advance(current, commands, transition) {
    const event = {
        commands,
        slide: current.slide.current.id,
        transitions: transition ? [current.slide] : [],
        feeds: current.feeds ?? {}
    };
    current.checkpoint = (await service.run(current.checkpoint, 'tick', event)).checkpoint;
}
el('next').onclick = () => tick([], true).catch((e) => log(e.message));
el('tick').onclick = () => tick().catch((e) => log(e.message));
el('send').onclick = async () => {
    try {
        await tick([{ entry: controller, input: JSON.parse(el('command').value) }]);
    } catch (e) {
        log(e.message);
    }
};
function number(name, fallback) {
    const value = Number(query.get(name) ?? fallback);
    if (!Number.isSafeInteger(value) || value < 0 || value > 1024) throw Error('Invalid ' + name);
    return value;
}
function showError(message) {
    log(message);
    el('error').textContent = message;
    el('error').hidden = false;
}
let requestedEntry = query.get('entry'),
    reset = false;
async function rebuild() {
    loaded = false;
    el('error').hidden = true;
    const catalog = JSON.parse(await read('catalog'));
    simulate = catalog.simulate;
    backend = catalog.backend;
    const screens = catalog.ids.filter((id) => !id.startsWith('controller/'));
    const current = await state();
    const fallback = current.entry ?? catalog.selected;
    active = requestedEntry ?? fallback;
    if (
        !catalog.ids.includes(active) &&
        !(active.startsWith('controller/') && catalog.ids.includes('controller/Project'))
    )
        throw Error('Unknown workspace entry ' + active);
    const controlsOnly = phoneOnly || active.startsWith('controller/');
    controller = active.startsWith('controller/')
        ? active
        : active.startsWith('slide/')
          ? 'controller/' + active.slice(6)
          : 'controller/Project';
    if (!catalog.ids.includes(controller)) controller = 'controller/Project';
    const hasController = catalog.ids.includes(controller);
    if (controlsOnly && !hasController) throw Error('No controller for ' + active);
    el('entry').replaceChildren(
        ...(screens.length ? screens : catalog.ids).map((id) => new Option(id, id))
    );
    el('entry').value = active;
    el('entry').parentElement.hidden = screens.length < 2;
    el('controls').hidden = !simulate;
    el('mock').hidden = simulate;
    el('state').readOnly = simulate;
    el('caption').textContent = simulate ? 'Public state' : 'Mock public state';
    const layout = el('layout').value;
    const [width, height = width] = layout.split('x').map(Number);
    const col = number('c', 0),
        row = number('r', 0);
    const columns = standalone ? number('columns', Math.max(col + 1, current.columns ?? 1)) : width;
    layoutSeen = [current.columns, current.rows].join();
    const rows = standalone ? number('rows', Math.max(row + 1, current.rows ?? 1)) : height;
    if (col >= columns || row >= rows) throw Error('Tile outside layout');
    await mutations;
    ports.splice(0).forEach((p) => p.close());
    service?.close();
    feedOverride = undefined;
    slide = undefined;
    if (simulate) await startService(await read('service'));
    const snapshot = await update(async (data) => {
        if (reset) {
            for (const key of ['slide', 'checkpoint', 'feeds', 'receipts']) delete data[key];
        }
        const fresh = !data.slide;
        if (fresh) data.slide = nextSlide();
        if (wallOnly && requestedEntry) data.entry = active;
        if (!standalone) {
            data.entry = active;
            data.columns = columns;
            data.rows = rows;
        }
        if (simulate && fresh) await advance(data, [], true);
        if (!fresh && standalone && !(wallOnly && requestedEntry)) return unchanged;
    });
    reset = false;
    reflect(snapshot);
    const wall = el('wall');
    const single = standalone || columns * rows > 9;
    const n = single ? 1 : columns,
        m = single ? 1 : rows;
    const selected = standalone ? row * columns + col : Number(el('tile').value);
    el('tile').hidden = !single;
    const total = controlsOnly ? 0 : n * m;
    const count = !hasController || wallOnly ? 0 : phoneOnly ? 1 : Number(el('controllers').value);
    el('phones').hidden = !hasController;
    el('openControl').hidden = !hasController;
    el('openWall').hidden = !total;
    const links = new URLSearchParams({ w: wallId, columns, rows, entry: active });
    el('openWall').href = url(
        '../wall?' + links + '&c=' + (selected % columns) + '&r=' + Math.floor(selected / columns)
    );
    el('openControl').href = url('../controller?' + links + '&l=gallery');
    const program = (id) => read('program?entry=' + encodeURIComponent(id));
    const code = total ? await program(active) : null;
    const control = count ? await program(controller) : null;
    // Keep the last painted view until both replacement programs are available.
    for (const name of ['view', 'wall', 'controller']) el(name).replaceChildren();
    wall.style.aspectRatio = 16 * n + '/' + 9 * m;
    wall.style.gridTemplateColumns = 'repeat(' + n + ',minmax(0,1fr))';
    wall.style.gridTemplateRows = 'repeat(' + m + ',minmax(0,1fr))';
    loaded = true;
    for (let i = 0; i < total + count; i++) {
        const isControl = i >= total;
        const originEntry = isControl ? controller : active;
        const index = single ? selected : i;
        const frame = document.createElement('iframe');
        frame.title = isControl ? 'Controller ' + (i - total + 1) : 'Screen ' + (index + 1);
        frame.sandbox = 'allow-scripts';
        frame.src = url('frame');
        frame.onload = () => {
            const { port1, port2 } = new MessageChannel();
            ports.push(port1);
            port1.onmessage = async ({ data }) => {
                if (data.log) return log(data.log);
                try {
                    if (data.type === 'read_clock') {
                        port1.postMessage({ type: 'workspace_clock', clockOffset: 0 });
                        return;
                    }
                    if (data.type === 'follow_public') {
                        following.add(port1);
                        publish(port1, await state());
                        return;
                    }
                    if (data.type === 'unfollow_public') {
                        following.delete(port1);
                        return;
                    }
                    let result;
                    let receipt;
                    if (data.name === '#dispatchOnce') {
                        if (
                            typeof data.input?.key !== 'string' ||
                            !data.input.key ||
                            data.input.key.length > 128
                        )
                            throw Error('Invalid command key');
                        receipt = {
                            key: JSON.stringify([originEntry, data.input.key]),
                            value: JSON.stringify(data.input.value)
                        };
                        data.name = '#dispatch';
                        data.input = data.input.value;
                    }
                    if (data.name === '#presentation' || data.name === '#navigate') {
                        if (!isControl) throw Error('Controller required');
                        const current = (await state()).slide;
                        const slides = Array.from(
                            { length: Math.max(4, current.sequence + 1) },
                            (_, i) => ({ id: 'slide-' + (i + 1), name: 'Slide ' + (i + 1) })
                        );
                        if (data.name === '#presentation')
                            result = {
                                slides,
                                active: current.current.id,
                                sequence: current.sequence,
                                canNavigate: true,
                                canZoom: false,
                                images: [],
                                preview: true
                            };
                        else {
                            const { expected, id, sequence } = data.input;
                            const destination = slides.find((s) => s.id === id);
                            if (!destination) throw Error('Unknown slide');
                            await update(async (draft) => {
                                if (
                                    draft.slide.current.id !== expected ||
                                    draft.slide.sequence !== sequence
                                )
                                    throw Error('Slide changed');
                                draft.slide = {
                                    ...nextSlide(draft.slide),
                                    current: { id, cue: destination.name, parameters: {} }
                                };
                                if (simulate) await advance(draft, [], true);
                            });
                            result = { requested: id };
                        }
                    } else if (data.name === '#dispatch') {
                        log(JSON.stringify(data.input));
                        if (simulate) {
                            if (!backend) throw Error('Launch a backend to send commands');
                            await tick([{ entry: originEntry, input: data.input }], false, receipt);
                        }
                        result = { queued: true };
                    } else if (
                        data.name === '#assetTile' ||
                        data.name === '#assetPart' ||
                        data.name === '#assetInfo'
                    ) {
                        const { path, version, index } = data.input;
                        if (path.startsWith('library/')) {
                            result = await libraryRequest(data.name, data.input);
                        } else {
                            const query = new URLSearchParams({ path });
                            if (data.name === '#assetInfo') query.set('info', '1');
                            else query.set('part', String(index));
                            if (version) query.set('version', version);
                            const response = await fetch(url('./asset?' + query));
                            if (!response.ok) throw Error('Unknown or changed preview asset');
                            result = await response.json();
                        }
                    } else if (data.name === '#public')
                        result = simulate
                            ? ((await state()).checkpoint?.state?.public ?? null)
                            : JSON.parse(el('state').value);
                    else if (simulate) result = await operate('call', data.name, data.input);
                    else {
                        const mocks = JSON.parse(el('functions').value);
                        if (!Object.hasOwn(mocks, data.name))
                            throw Error('Add a mock for ' + data.name);
                        result = mocks[data.name];
                    }
                    port1.postMessage({ id: data.id, result });
                } catch (e) {
                    log(e.message);
                    port1.postMessage({ id: data.id, error: e.message });
                }
            };
            frame.contentWindow.postMessage(
                {
                    code: isControl ? control : code,
                    context: isControl
                        ? { slide }
                        : {
                              slide,
                              col: index % columns,
                              row: Math.floor(index / columns),
                              layout: {
                                  columns,
                                  rows,
                                  screenWidth: 1920,
                                  screenHeight: 1080
                              }
                          }
                },
                '*',
                [port2]
            );
        };
        if (standalone) el('view').append(frame);
        else if (isControl) {
            frame.style.height = '380px';
            el('controller').append(frame);
        } else wall.append(frame);
    }
}
let layoutSeen;
let queue = Promise.resolve(),
    revision = 0;
function reload() {
    const requested = ++revision;
    queue = queue
        .then(() => (requested === revision ? rebuild() : undefined))
        .catch((e) => showError(e.message));
}
for (let i = 0; i < 64; i++)
    el('tile').add(
        new Option('Column ' + ((i % 16) + 1) + ' · Row ' + (Math.floor(i / 16) + 1), String(i))
    );
el('controllers').onchange = el('tile').onchange = el('layout').onchange = reload;
el('entry').onchange = () => {
    requestedEntry = el('entry').value;
    reload();
};
el('reload').onclick = () => {
    reset = true;
    reload();
};
reload();
async function sync() {
    try {
        if (loaded) {
            const next = await state();
            if (
                standalone &&
                ((!requestedEntry && next.entry && next.entry !== active) ||
                    (next.columns &&
                        !query.has('columns') &&
                        [next.columns, next.rows].join() !== layoutSeen))
            )
                reload();
            else if (next.slide) reflect(next);
        }
    } catch (e) {
        log(e.message);
    }
    setTimeout(sync, 1000);
}
sync();
async function watch() {
    try {
        const next = await (await fetch(url('mode'))).json();
        if (next.version !== mode.version) {
            mode = next;
            log('Source changed · restarting preview and resetting state');
            reload();
        }
    } catch (e) {
        log(e.message);
    }
    if (!mode.client) setTimeout(watch, 1000);
}
if (mode.client) {
    const { createHotContext } = await import(mode.client);
    const hot = createHotContext('/__vizzy/playground');
    hot.on('vizzy:changed', watch);
    await watch();
} else setTimeout(watch, 1000);
