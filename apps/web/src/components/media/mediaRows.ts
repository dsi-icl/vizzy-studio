import { useRef, useState, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react';

const CONTROL =
    'button, a, input, select, textarea, label, [role="menuitem"], [role="checkbox"], [data-row-control]';

/** Whether an event on a row came from one of its own controls, or from outside it (a portal). */
function fromControl(e: SyntheticEvent<HTMLElement>) {
    const row = e.currentTarget;
    const target = e.target;
    if (!(target instanceof Element) || !row.contains(target)) return true;
    const hit = target.closest(CONTROL);
    return !!hit && hit !== row && row.contains(hit);
}

/**
 * A media row or tile that opens the full-size preview when clicked anywhere, or with Enter when
 * focused. Its checkbox, menu and buttons keep their own clicks. With `select`, Shift-click and
 * ⌘/Ctrl-click extend or toggle the selection instead, and Space toggles it.
 */
export function mediaRow({
    name,
    open,
    select
}: {
    name: string;
    open?: () => void;
    select?: (range: boolean) => void;
}) {
    if (!open && !select) return {};
    return {
        tabIndex: 0,
        'aria-label': open ? name + ', open full size' : name,
        onMouseDown: (e: MouseEvent<HTMLElement>) => {
            if (select && e.shiftKey && !fromControl(e)) e.preventDefault();
        },
        onClick: (e: MouseEvent<HTMLElement>) => {
            if (fromControl(e)) return;
            if (select && (e.shiftKey || e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                select(e.shiftKey);
                return;
            }
            open?.();
        },
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' && open) {
                e.preventDefault();
                open();
            } else if (e.key === ' ' && select) {
                e.preventDefault();
                select(e.shiftKey);
            }
        }
    };
}

/**
 * Selection over a list shown in `order`: toggle one, or extend from the last one picked to this
 * one (Shift). Ids no longer shown drop out.
 */
export function useMediaSelection(order: string[]) {
    const [picked, setPicked] = useState<Set<string>>(() => new Set());
    const anchor = useRef<string | null>(null);
    const selected = order.filter((id) => picked.has(id));
    const toggle = (id: string, range = false) => {
        const from = anchor.current ? order.indexOf(anchor.current) : -1;
        const to = order.indexOf(id);
        setPicked((old) => {
            const next = new Set(old.size ? order.filter((x) => old.has(x)) : []);
            if (range && from >= 0 && to >= 0) {
                for (const x of order.slice(Math.min(from, to), Math.max(from, to) + 1))
                    next.add(x);
            } else if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
        if (!range) anchor.current = id;
    };
    const clear = () => {
        anchor.current = null;
        setPicked(new Set());
    };
    const all = (on: boolean) => {
        anchor.current = null;
        setPicked(new Set(on ? order : []));
    };
    return { selected, has: (id: string) => picked.has(id), toggle, clear, all };
}
