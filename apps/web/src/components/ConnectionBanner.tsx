import { OfflineBanner } from '@repo/ui/components/offline-banner';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { useEditorStore } from '~/lib/editorStore';

const recoveredStore = (() => {
    let show = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const listeners = new Set<() => void>();
    const notify = () => listeners.forEach((l) => l());
    return {
        flash() {
            if (timer) clearTimeout(timer);
            show = true;
            notify();
            timer = setTimeout(() => {
                show = false;
                timer = null;
                notify();
            }, 2000);
        },
        subscribe(cb: () => void) {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        getSnapshot() {
            return show;
        }
    };
})();

export function ConnectionBanner() {
    const connectionStatus = useEditorStore((s) => s.connectionStatus);
    const showRecovered = useSyncExternalStore(
        (cb) => recoveredStore.subscribe(cb),
        () => recoveredStore.getSnapshot(),
        () => false
    );
    const wasDisconnectedRef = useRef(false);

    useEffect(() => {
        if (connectionStatus === 'reconnecting' || connectionStatus === 'disconnected') {
            wasDisconnectedRef.current = true;
        } else if (connectionStatus === 'connected' && wasDisconnectedRef.current) {
            wasDisconnectedRef.current = false;
            recoveredStore.flash();
        }
    }, [connectionStatus]);

    const state =
        connectionStatus === 'reconnecting'
            ? 'reconnecting'
            : connectionStatus === 'disconnected'
              ? 'offline'
              : showRecovered
                ? 'recovered'
                : null;
    if (state) return <OfflineBanner state={state} className="m-2 mb-0" />;

    return null;
}
