import { h, defineElement, subscribe } from '@dsi-icl/vizzy-sdk';
export default defineElement(() => {
    const count = document.createElement('strong');
    subscribe<number>('count', (countValue) => {
        count.textContent = String(countValue ?? 0);
    });
    return h('div', null, count);
});
