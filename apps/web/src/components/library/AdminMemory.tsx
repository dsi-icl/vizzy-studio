import {
    createContext,
    useContext,
    useLayoutEffect,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

// Private filters stay in this authenticated admin shell. Never retain
// selections, open dialogs or server results in browser storage.
const Memory = createContext<Map<string, unknown> | null>(null);
export function AdminMemory({ children }: { children: ReactNode }) {
    const [store] = useState(() => new Map<string, unknown>());
    return <Memory.Provider value={store}>{children}</Memory.Provider>;
}
export function useAdminState<T>(key: string, initial: T | (() => T)) {
    const store = useContext(Memory);
    const pair = useState<T>(() =>
        store?.has(key)
            ? (store.get(key) as T)
            : typeof initial === 'function'
              ? (initial as () => T)()
              : initial
    );
    const [value] = pair;
    useLayoutEffect(() => {
        store?.set(key, value);
    }, [key, value, store]);
    return pair;
}

export function useAdminScroll(element: RefObject<HTMLDivElement | null>, page: string) {
    const [offsets] = useState(() => new Map<string, number>());
    useLayoutEffect(() => {
        const root = element.current;
        if (!root) return;
        const target = offsets.get(page) ?? 0;
        const remember = () => offsets.set(page, root.scrollTop);
        const observer = new MutationObserver(restore);
        function stop() {
            observer.disconnect();
            root?.removeEventListener('wheel', stop);
            root?.removeEventListener('touchstart', stop);
            root?.removeEventListener('keydown', stop);
            root?.addEventListener('scroll', remember);
        }
        function restore() {
            if (!root) return;
            root.scrollTop = target;
            if (Math.abs(root.scrollTop - target) < 2) stop();
        }
        observer.observe(root, { childList: true, subtree: true });
        root.addEventListener('wheel', stop);
        root.addEventListener('touchstart', stop);
        root.addEventListener('keydown', stop);
        restore();
        const timeout = setTimeout(stop, 4000);
        return () => {
            clearTimeout(timeout);
            stop();
            root.removeEventListener('scroll', remember);
        };
    }, [element, page, offsets]);
}
