import { defineElement, h, subscribe } from '@dsi-icl/vizzy-sdk';

// Deterministic noise per mode, so a command visibly changes every panel's canvas.
function paint(canvas: HTMLCanvasElement, mode: string) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const image = context.createImageData(canvas.width, canvas.height);
    let seed = [...mode].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    for (let i = 0; i < image.data.length; i += 4) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        image.data[i] = seed & 255;
        image.data[i + 1] = (seed >>> 8) & 255;
        image.data[i + 2] = (seed >>> 16) & 255;
        image.data[i + 3] = 255;
    }
    context.putImageData(image, 0, 0);
}

export default defineElement(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    canvas.style.cssText = 'display:block;width:100vw;height:100vh';
    let mode = '';
    const draw = (next: string) => {
        if (next === mode) return;
        mode = next;
        paint(canvas, mode);
    };
    draw('idle');
    subscribe<string>('mode', (value) => draw(value ?? 'idle'));
    return <main style="margin:0">{canvas}</main>;
});
