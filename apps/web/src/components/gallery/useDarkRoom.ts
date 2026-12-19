import { useLayoutEffect } from 'react';

/**
 * The Gallery device and its controller sit in a dark room (decision 51): while `active`, the page
 * is dark whatever the theme preference, and the preference is restored on leaving.
 */
export function useDarkRoom(active: boolean) {
    useLayoutEffect(() => {
        if (!active) return;
        const root = document.documentElement;
        const before = {
            light: root.classList.contains('light'),
            dark: root.classList.contains('dark')
        };
        const apply = () => {
            if (root.classList.contains('light')) root.classList.remove('light');
            if (!root.classList.contains('dark')) root.classList.add('dark');
        };
        apply();
        // The theme provider follows the system theme; keep the room dark if it changes.
        const observer = new MutationObserver(apply);
        observer.observe(root, { attributes: true, attributeFilter: ['class'] });
        return () => {
            observer.disconnect();
            root.classList.toggle('light', before.light);
            root.classList.toggle('dark', before.dark);
        };
    }, [active]);
}
