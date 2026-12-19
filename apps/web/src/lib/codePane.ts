/**
 * Whether focus is in the code under the slide (Split mode's `data-code-pane` element): ⌘S saves
 * the pane that has focus, so the slide's shortcut and the code's both ask this.
 */
export function focusInCodePane() {
    return !!document.activeElement?.closest('[data-code-pane]');
}
