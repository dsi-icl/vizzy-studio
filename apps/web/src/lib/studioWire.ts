// Control messages are JSON. Keep UUID replies and the Yjs payload on the binary bus.
export const STUDIO_READY = 0x26,
    STUDIO_EDIT = 0x27;
export function readyFrame(id: string) {
    const frame = new Uint8Array(17);
    frame[0] = STUDIO_READY;
    const hex = id.replaceAll('-', '');
    for (let i = 0; i < 16; i++) frame[i + 1] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return frame;
}
export function readReady(frame: ArrayBuffer) {
    if (frame.byteLength !== 17) return;
    const h = Array.from(new Uint8Array(frame, 1), (b) => b.toString(16).padStart(2, '0')).join('');
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}
export function editFrame(
    source: string,
    path: string,
    version: number,
    request: string,
    update: Uint8Array
) {
    const head = new TextEncoder().encode(JSON.stringify({ source, path, version, request }));
    const frame = new Uint8Array(3 + head.length + update.length);
    frame[0] = STUDIO_EDIT;
    new DataView(frame.buffer).setUint16(1, head.length);
    frame.set(head, 3);
    frame.set(update, 3 + head.length);
    return frame;
}
