import { defineElement, h, onSlideChange, publicState, call } from '@vizzy/sdk';

export default defineElement(({ col, row }) => {
    const count = document.createElement('strong');
    const title = document.createElement('div');
    const report = document.createElement('small');
    title.textContent = 'Audience pulse';
    onSlideChange((event) => {
        title.textContent = event.current.cue || event.current.id;
    });
    async function refresh() {
        try {
            const live = await publicState<{ votes: number }>();
            count.textContent = String(live?.votes ?? 0);
        } catch {
            count.textContent = '…';
        }
    }
    async function summary() {
        try {
            report.textContent = 'Last report · ' + (await call<number>('Report'));
        } catch {
            report.textContent = 'Waiting for report';
        }
    }
    void refresh();
    setInterval(refresh, 2000);
    if (!col && !row) {
        void summary();
        setInterval(summary, 60000);
    }
    return (
        <main style="display:grid;place-content:center;text-align:center;gap:2vh;background:#112539;color:white;font:5vw system-ui;height:100vh">
            {title}
            <div style="color:#72efbc;font-size:22vw;line-height:1">{count}</div>votes{report}
        </main>
    );
});
