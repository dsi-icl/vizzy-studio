import { createContext, use } from 'react';

/**
 * A project viewer's editor (decision 100): the slides as they are, to look at and move between, with no
 * control that changes them. The server refuses their changes whatever the page sends.
 */
export const EditorReadOnly = createContext(false);

export function useEditorReadOnly() {
    return use(EditorReadOnly);
}
