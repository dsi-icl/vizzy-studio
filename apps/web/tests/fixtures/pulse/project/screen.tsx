import { defineElement, h, onSlideChange, subscribe, call } from '@dsi-icl/vizzy-sdk';

export default defineElement(({ col, row }) => {
    const count = document.createElement('strong');
    const title = document.createElement('div');
    const report = document.createElement('small');
    title.textContent = 'Audience pulse';
    onSlideChange((event) => {
        title.textContent = event.current.cue || event.current.id;
    });
    subscribe<number>('votes', (votes) => {
        count.textContent = String(votes ?? 0);
    });
    async function summary() {
        try {
            report.textContent = 'Last report · ' + (await call<number>('Report'));
        } catch {
            report.textContent = 'Waiting for report';
        }
    }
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
