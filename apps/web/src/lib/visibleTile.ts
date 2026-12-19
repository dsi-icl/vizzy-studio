// Only for foreground GETs. Keep the caller's request slot and original deadline.
export async function visibleTile(
    url: string,
    signal: AbortSignal,
    onRetry?: (reason: string) => void,
    request: (url: string, options: RequestInit) => Promise<Response> = fetch
) {
    const read = () => request(url, { signal, credentials: 'same-origin', priority: 'high' });
    signal.throwIfAborted();
    try {
        const first = await read();
        // A balancer can still route to a departing gateway during a health-check interval.
        if (![502, 503, 504].includes(first.status) || first.headers.has('Retry-After'))
            return first;
        await first.body?.cancel().catch(() => {});
        signal.throwIfAborted();
        onRetry?.('HTTP ' + first.status);
    } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof TypeError)) throw error;
        onRetry?.(String((error as { code?: string }).code ?? 'network'));
    }
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
            () => {
                signal.removeEventListener('abort', cancel);
                resolve();
            },
            150 + Math.floor(Math.random() * 450)
        );
        function cancel() {
            clearTimeout(timer);
            reject(signal.reason);
        }
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
    });
    signal.throwIfAborted();
    return read();
}
