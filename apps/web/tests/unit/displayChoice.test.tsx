import { expect, test } from 'bun:test';

import { renderToString } from 'react-dom/server';

import { DisplayChoice } from '../../src/components/DisplayChoice';

// Decision 104: new project, project formats, new signage loop and the loop editor all choose
// with WallPresetPicker, which shows this choice and which offers only the facility's displays.
const display = { columns: 4, rows: 2, screenWidth: 1920, screenHeight: 1080 };
const forged = { columns: 3, rows: 2, screenWidth: 1920, screenHeight: 1080 };

const render = (
    displays: { wallId: string; name: string; layout: typeof display }[],
    value: typeof display
) =>
    renderToString(
        <DisplayChoice presets={displays} value={value} onChange={() => {}} />
    ).replaceAll('<!-- -->', '');

test("the picker offers only the facility's displays, with no size of one's own", () => {
    const html = render([{ wallId: 'wall-1', name: 'Data wall', layout: display }], forged);
    expect(html).toContain('Data wall (4×2 · 1920×1080px)');
    expect(html).not.toContain('Custom size');
    expect(html).not.toContain('Columns');
    expect(html.match(/<option/g)).toHaveLength(2);
});

test('with no displays yet, the picker says who can add one', () => {
    const html = render([], forged);
    expect(html).toContain(
        'No displays are set up yet. An administrator can add one in Operations.'
    );
    expect(html).not.toContain('Columns');
});
