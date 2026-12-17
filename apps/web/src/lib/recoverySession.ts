const name = 'vizzy:recovery-lock';
export function lockRecoveryTabs() {
    window.dispatchEvent(new Event(name));
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(name);
    channel.postMessage('lock');
    channel.close();
}
export function watchRecoveryLock(lock: () => void) {
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(name);
    if (channel) channel.onmessage = lock;
    window.addEventListener(name, lock);
    window.addEventListener('pagehide', lock);
    const restore = (event: PageTransitionEvent) => {
        if (event.persisted) lock();
    };
    window.addEventListener('pageshow', restore);
    return () => {
        channel?.close();
        window.removeEventListener(name, lock);
        window.removeEventListener('pagehide', lock);
        window.removeEventListener('pageshow', restore);
    };
}
