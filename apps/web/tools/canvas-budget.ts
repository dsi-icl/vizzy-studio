import { BSON } from 'mongodb';

import type { Layer } from '../src/lib/types';
import { Canvas } from '../src/server/yjs/canvas';
const layer: Layer = {
    type: 'shape',
    shape: 'rectangle',
    numericId: 7,
    fill: '#fff',
    strokeColor: '#000',
    strokeWidth: 1,
    strokeDash: [],
    cornerRadius: 0,
    config: {
        cx: 0,
        cy: 0,
        width: 80,
        height: 20,
        scaleX: 1,
        scaleY: 1,
        zIndex: 1,
        rotation: 0,
        visible: true
    }
};

for (const count of [100, 500, 1000, 2500]) {
    const layers = Array.from({ length: count }, (_, i) => ({
        ...layer,
        numericId: i + 1,
        config: { ...layer.config, cx: i * 11, zIndex: i }
    }));
    const slide = { id: 'slide', name: 'Budget', order: 0, layers };
    const canvas = new Canvas('slide', layers);
    const editor = {};
    for (let i = 1; i <= Math.min(100, count); i++) {
        const current = canvas.get(i)!;
        canvas.upsert({ ...current, config: { ...current.config, cy: 50 } }, editor);
    }
    const start = performance.now();
    const update = canvas.checkpoint();
    const encodeMs = performance.now() - start;
    const check = performance.now();
    const restored = new Canvas('slide', [], update);
    if (restored.get(1)?.config.cy !== 50) throw Error('Checkpoint did not restore');
    const restoreMs = performance.now() - check;
    const bytes = BSON.calculateObjectSize({
        content: { slides: [slide] },
        canvasCheckpoints: [{ slideId: slide.id, update, fingerprint: '0'.repeat(64) }]
    });
    console.log({
        count,
        bytes,
        checkpointBytes: update.length,
        encodeMs: Math.round(encodeMs),
        restoreMs: Math.round(restoreMs)
    });
    canvas.doc.destroy();
    restored.doc.destroy();
}
