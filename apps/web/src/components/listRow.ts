import { cn } from '@repo/ui/lib/utils';

/**
 * The row of the editor's lists, the slide rail and Layers (prototype `.layers .ly-sel`): a quiet
 * row that the pointer tints, and the selection filled with the accent and outlined. Secondary
 * controls inside it reveal on hover and focus (`reveal-host`).
 */
export function listRowClass(selected: boolean, className?: string) {
    return cn(
        'reveal-host rounded-ctl border',
        selected ? 'border-accent bg-accent-bg text-text' : 'border-transparent hover:bg-hover',
        className
    );
}
