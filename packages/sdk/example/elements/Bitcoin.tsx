import { defineElement, h, publicState } from '@vizzy/sdk';

export const parameters = {
    title: { label: 'Heading', default: 'Bitcoin transactions' },
    bars: { label: 'Recent transactions', default: 32, min: 4, max: 64 },
    showHash: { label: 'Show latest transaction ID', default: true }
} as const;

type Summary = {
    updates: number;
    count: number;
    latest: string | null;
    metric?: string;
    paused?: boolean;
    amounts?: number[];
    outputs?: number[];
    updated?: number;
};
export default defineElement(({ parameters: values }) => {
    const count = document.createElement('strong');
    const caption = document.createElement('small');
    const chart = document.createElement('div');
    chart.style.cssText = 'display:flex;align-items:end;gap:0.6vw;height:30vh';
    const status = document.createElement('div');
    const hash = document.createElement('div');
    async function refresh() {
        try {
            const live = await publicState<Summary>();
            const amount = live?.metric === 'value';
            caption.textContent =
                (amount ? 'Total BTC outputs' : 'Outputs per transaction') + ' · oldest to newest';
            const outputs = ((amount ? live?.amounts : live?.outputs) ?? [])
                .slice(0, Number(values?.bars ?? parameters.bars.default))
                .reverse();
            const peak = Math.max(1, ...outputs);
            chart.replaceChildren(
                ...outputs.map((n) => {
                    const bar = document.createElement('span');
                    bar.style.cssText =
                        'flex:1;background:#ffb74a;border-radius:0.4vw;height:' +
                        Math.max(2, (n * 100) / peak) +
                        '%';
                    bar.title = amount ? (n / 1e8).toFixed(8) + ' BTC' : n + ' outputs';
                    return bar;
                })
            );
            count.textContent = String(live?.count ?? 0);
            status.textContent = !live?.latest
                ? 'Waiting for the approved feed'
                : (live.updated && Date.now() - live.updated > 60000
                      ? 'Last known sample · '
                      : '') +
                  live.updates +
                  ' saved updates';
            if (live?.paused) status.textContent = 'Paused · ' + status.textContent;
            hash.textContent = values?.showHash === false ? '' : (live?.latest?.slice(0, 32) ?? '');
        } catch {
            status.textContent = 'Backend unavailable';
        } finally {
            setTimeout(refresh, 3000);
        }
    }
    void refresh();
    return (
        <main style="box-sizing:border-box;height:100vh;padding:5vh 5vw;display:grid;align-content:space-between;background:#101c31;color:#f3f7ff;font:3vw system-ui">
            <div style="display:flex;align-items:center;justify-content:space-between">
                {values?.title ?? parameters.title.default}
                <span style="color:#ffb74a;font-size:6vw">{count}</span>
            </div>
            <div>
                {chart}
                {caption}
            </div>
            <div style="font-size:2.3vw">
                {status}
                <div style="font-family:monospace;color:#a8bfdb">{hash}</div>
            </div>
        </main>
    );
});
