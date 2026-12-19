/** Whether a key press belongs to a text field rather than to the editor's shortcuts. */
export function isTypingTarget(target: EventTarget | null) {
    return (
        target instanceof HTMLElement &&
        (target.closest('input, textarea, select') !== null || target.isContentEditable)
    );
}
