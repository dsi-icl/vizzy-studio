// Session storage survives a reload without putting the editor key in a project or URL.
let tab: string | undefined;
export function editorHistoryId() {
    if (tab) return tab;
    const key = 'vizzy.editor.history';
    tab = crypto.randomUUID();
    try {
        const existing = sessionStorage.getItem(key);
        if (existing && /^[0-9a-f-]{36}$/.test(existing)) tab = existing;
        sessionStorage.setItem(key, tab);
    } catch {
        /* A private browser can still reconnect in the current page. */
    }
    return tab;
}
