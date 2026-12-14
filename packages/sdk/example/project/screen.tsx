import { h, defineElement, publicState } from '@vizzy/sdk';
export default defineElement(() => {
    const count = document.createElement('strong');
    void publicState<{ count: number }>().then((state) => {
        count.textContent = String(state?.count ?? 0);
    });
    return h('div', null, count);
});
