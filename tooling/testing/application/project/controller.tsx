import { defineElement, dispatch, h, subscribe } from '@dsi-icl/vizzy-sdk';

export default defineElement(() => {
    const status = document.createElement('output');
    status.textContent = 'idle';
    subscribe<string>('mode', (mode) => {
        status.textContent = mode ?? 'idle';
    });
    return (
        <main>
            {status}
            <button onClick={() => void dispatch({ mode: 'reset' })}>Reset</button>
        </main>
    );
});
