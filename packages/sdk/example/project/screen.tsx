import { h, defineElement, publicState } from '@vizzy/sdk';
export default defineElement(() => {
    const count = document.createElement('strong');
    const updates = document.createElement('div');
    const hash = document.createElement('div');
    async function refresh() {
        try {
            const value = await publicState<{
                count: number;
                latest: string | null;
                updates: number;
            }>();
            updates.textContent = value ? value.updates + ' saved feed updates' : '';
            count.textContent = String(value?.count ?? 0);
            hash.textContent = value?.latest?.slice(0, 24) ?? 'Waiting for the feed';
        } catch {
            hash.textContent = 'Waiting for the backend';
        }
    }
    void refresh();
    setInterval(refresh, 3000);
    return (
        <main style="display:grid;place-content:center;gap:1em;height:100vh;background:#111b31;color:#f4f8ff;font:4vw system-ui;text-align:center">
            Recent Bitcoin transactions
            <div style="font-size:3em;color:#ffc25e">{count}</div>
            <div style="font-size:.5em">{updates}</div>
            <div style="font:0.6em monospace">{hash}</div>
        </main>
    );
});
