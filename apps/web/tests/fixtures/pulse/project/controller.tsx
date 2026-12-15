import { defineElement, h, dispatch } from '@dsi-icl/vizzy-sdk';
export default defineElement(() => {
    const status = document.createElement('p');
    async function vote() {
        try {
            await dispatch('vote');
            status.textContent = 'Vote queued';
        } catch {
            status.textContent = 'Backend unavailable';
        }
    }
    return (
        <main style="padding:2rem;font:20px system-ui;color:white;background:#112539;min-height:100vh">
            <button style="padding:1em 2em;font:inherit" onClick={vote}>
                Vote
            </button>
            {status}
        </main>
    );
});
