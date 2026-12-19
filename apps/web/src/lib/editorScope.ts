import { EditorEngine } from './editorEngine';

/**
 * Slides, Split and Source are one place to the person (finding 33): the editor keeps its live
 * scope while they move between them, so coming back shows the slide at once, not a reload.
 */
export function keepsEditorScope(projectId: string, pathname: string) {
    return (
        pathname.startsWith('/quarry/editor/' + projectId + '/') ||
        pathname === '/quarry/editor/' + projectId ||
        pathname === '/quarry/projects/' + projectId + '/source'
    );
}

/** Leaves the project's live scope unless the next page is another mode of the same project. */
export function releaseEditorScope(projectId: string, nextPathname: string) {
    const engine = EditorEngine.getInstance();
    if (!engine.holds(projectId) || keepsEditorScope(projectId, nextPathname)) return;
    engine.leaveScope();
}
