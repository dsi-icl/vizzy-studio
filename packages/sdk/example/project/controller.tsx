import { defineElement, dispatch, h, publicState } from '@vizzy/sdk';

export default defineElement(() => {
    const status = document.createElement('div');
    async function send(action: string) {
        try {
            await dispatch(action);
            status.textContent = 'Command queued';
        } catch {
            status.textContent = 'Launch the release to control it';
        }
    }
    async function refresh() {
        try {
            const value = await publicState<{ paused: boolean; metric: string }>();
            status.textContent = value
                ? (value.paused ? 'Paused' : 'Live') +
                  ' · ' +
                  (value.metric === 'value' ? 'BTC outputs' : 'Output count')
                : 'No active feed backend';
        } catch {
            status.textContent = 'Waiting for backend';
        } finally {
            setTimeout(refresh, 3000);
        }
    }
    void refresh();
    const style =
        'font:inherit;padding:.55em .75em;border:1px solid #73869f;border-radius:6px;background:#263853;color:white;cursor:pointer';
    return (
        <main style="box-sizing:border-box;min-height:100vh;background:#101c31;color:white;font:14px system-ui;padding:12px">
            <strong>Bitcoin</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0">
                <button style={style} onClick={() => send('outputs')}>
                    Outputs
                </button>
                <button style={style} onClick={() => send('value')}>
                    BTC value
                </button>
                <button style={style} onClick={() => send('pause')}>
                    Pause
                </button>
                <button style={style} onClick={() => send('resume')}>
                    Resume
                </button>
            </div>
            {status}
        </main>
    );
});
