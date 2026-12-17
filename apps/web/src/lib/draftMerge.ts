import { diffLines } from 'diff';

type Edit = { start: number; end: number; text: string };
function edits(base: string, next: string) {
    const parts = diffLines(base, next, { timeout: 60, maxEditLength: 800 });
    if (!parts) return;
    const changes: Edit[] = [];
    let offset = 0;
    for (const part of parts) {
        if (!part.added && !part.removed) {
            offset += part.value.length;
            continue;
        }
        let last = changes.at(-1);
        if (!last || last.end !== offset) {
            last = { start: offset, end: offset, text: '' };
            changes.push(last);
        }
        if (part.removed) last.end = offset += part.value.length;
        else last.text += part.value;
    }
    return changes;
}

// Use the last synced text as the common ancestor. Only propose a merge
// when all hunks are independent, or identical on both sides.
export function mergeDraft(base: string, local: string, shared: string) {
    if (local === base || local === shared) return shared;
    if (shared === base) return local;
    const mine = edits(base, local),
        theirs = edits(base, shared);
    if (!mine || !theirs) return;
    const sorted = mine.concat(theirs).sort((a, b) => a.start - b.start);
    let previous: Edit | undefined;
    const output: string[] = [];
    for (const edit of sorted) {
        if (previous) {
            if (
                previous.start === edit.start &&
                previous.end === edit.end &&
                previous.text === edit.text
            )
                continue;
            if (previous.end > edit.start || previous.start === edit.start) return;
        }
        output.push(base.slice(previous?.end ?? 0, edit.start), edit.text);
        previous = edit;
    }
    return output.join('') + base.slice(previous?.end ?? 0);
}
