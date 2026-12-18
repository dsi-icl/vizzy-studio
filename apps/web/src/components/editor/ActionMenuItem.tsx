import { DropdownMenuItem, DropdownMenuShortcut } from '@repo/ui/components/dropdown-menu';
import { TipButton } from '@repo/ui/components/tip-button';
import { useNavigate } from '@tanstack/react-router';
import { createElement } from 'react';

import {
    actionOf,
    iconOf,
    isAvailable,
    labelOf,
    runAction,
    type ActionId,
    type ActionTarget
} from '~/lib/editorActions';
import { useEditorStore } from '~/lib/editorStore';

/**
 * A registry action as a menu item (decision 89): its icon, label and shortcut, and running it.
 * The slide menu and the Layers and Slides row menus use this, so none keeps its own copy.
 */
export function ActionMenuItem({
    id,
    target = {},
    onRun
}: {
    id: ActionId;
    target?: Omit<ActionTarget, 'navigate'>;
    onRun?: () => void;
}) {
    const navigate = useNavigate();
    // Re-render when the state behind a toggled label (Lock / Unlock) changes.
    const s = useEditorStore();
    const action = actionOf(id);
    // Menus leave out what does not apply rather than greying it.
    if (!isAvailable(id, s, target)) return null;
    return (
        <DropdownMenuItem
            variant={action.destructive ? 'destructive' : 'default'}
            onClick={() => {
                runAction(id, { ...target, navigate: (link) => void navigate(link) });
                onRun?.();
            }}
        >
            {createElement(iconOf(id, s))} {labelOf(id, s)}
            {action.shortcut && <DropdownMenuShortcut>{action.shortcut}</DropdownMenuShortcut>}
        </DropdownMenuItem>
    );
}

/** A registry action as an icon button with its label and shortcut as the tip (inspector). */
export function ActionButton({ id }: { id: ActionId }) {
    const s = useEditorStore();
    const action = actionOf(id);
    const label = labelOf(id, s);
    return (
        <TipButton
            tip={action.shortcut ? `${label} (${action.shortcut})` : label}
            aria-label={label}
            onClick={() => runAction(id)}
        >
            {createElement(iconOf(id, s))}
        </TipButton>
    );
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/**
 * For a menu that belongs to a list row: React events bubble out of the portal to the row, which
 * would select it, start a drag or take Enter. Spread on the row menu's content.
 */
export const rowMenuEvents = {
    onClick: stop,
    onDoubleClick: stop,
    onPointerDown: stop,
    onKeyDown: stop
};
