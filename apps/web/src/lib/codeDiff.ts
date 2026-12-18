/**
 * Bounds for showing a code difference. Generated or minified sources would make the merge view
 * slow to diff and to draw, so texts past these limits are never handed to it.
 */
export const diffLimits = {
    /** Characters per side. */
    characters: 300_000,
    /** Lines per side. */
    lines: 10_000,
    /** Characters in the longest line (minified code is one long line). */
    lineLength: 4_000,
    /** Milliseconds the merge view may spend on its diff before settling for a coarser one. */
    timeout: 75
} as const;

function measure(text: string) {
    let lines = 1,
        longest = 0,
        start = 0;
    for (let end = text.indexOf('\n'); ; end = text.indexOf('\n', start)) {
        const stop = end < 0 ? text.length : end;
        longest = Math.max(longest, stop - start);
        if (end < 0) return { lines, longest };
        lines++;
        start = end + 1;
    }
}

/** Why the two texts are too large to compare, or undefined when the merge view can show them. */
export function diffTooLarge(before: string, after: string) {
    for (const text of [before, after]) {
        if (text.length > diffLimits.characters)
            return 'more than ' + diffLimits.characters.toLocaleString('en') + ' characters';
        const { lines, longest } = measure(text);
        if (lines > diffLimits.lines)
            return 'more than ' + diffLimits.lines.toLocaleString('en') + ' lines';
        if (longest > diffLimits.lineLength)
            return (
                'a line longer than ' + diffLimits.lineLength.toLocaleString('en') + ' characters'
            );
    }
    return undefined;
}
