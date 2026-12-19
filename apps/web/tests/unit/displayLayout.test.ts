import { expect, test } from 'bun:test';

import { requireDisplayLayout, UNKNOWN_DISPLAY_LAYOUT } from '../../src/lib/displayLayout';

// Decision 104: content takes a layout from one of the facility's displays.
const display = { columns: 4, rows: 2, screenWidth: 1920, screenHeight: 1080 };
const forged = { columns: 3, rows: 2, screenWidth: 1920, screenHeight: 1080 };
const displays = [{ layout: display }];

test("a display's layout is accepted and any other size is refused", () => {
    expect(() => requireDisplayLayout(display, displays)).not.toThrow();
    expect(() => requireDisplayLayout(forged, displays)).toThrow(UNKNOWN_DISPLAY_LAYOUT);
    expect(() => requireDisplayLayout(display, [])).toThrow(UNKNOWN_DISPLAY_LAYOUT);
});

test('a layout kept unchanged on an update stays, and changing to another size is refused', () => {
    expect(() => requireDisplayLayout(forged, displays, forged)).not.toThrow();
    expect(() => requireDisplayLayout(forged, displays, display)).toThrow(UNKNOWN_DISPLAY_LAYOUT);
    expect(() => requireDisplayLayout(display, displays, forged)).not.toThrow();
});
