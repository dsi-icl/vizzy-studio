import { expect, test } from 'bun:test';

import { CARD_FORMATS_CHARACTERS, formatsChip, formatsOf } from '../../src/lib/projectFormats';

const screen = { screenWidth: 1920, screenHeight: 1080 };
const observatory = { ...screen, columns: 16, rows: 4 };
const lab = { ...screen, columns: 2, rows: 2 };
const single = { ...screen, columns: 1, rows: 1 };
const project = (defaultStageId: string, ...layouts: (typeof lab)[]) => ({
    defaultStageId,
    stages: layouts.map((layout, order) => ({ id: `stage-${order}`, order, layout }))
});

test("a project's own wall leads its formats, then the others in order", () => {
    expect(formatsOf(project('stage-1', lab, observatory, single))).toEqual([
        observatory,
        lab,
        single
    ]);
    expect(formatsOf(project('missing', lab, observatory))).toEqual([lab, observatory]);
    expect(formatsOf(project('stage-0'))).toEqual([]);
    expect(formatsChip(project('stage-0'))).toBeNull();
});

test('the chip shows every format with the glyph of its own wall and names them all', () => {
    expect(formatsChip(project('stage-0', observatory, lab))).toEqual({
        glyph: observatory,
        shown: ['16 × 4', '2 × 2'],
        more: 0,
        label: 'Formats: 16 × 4, 2 × 2'
    });
    expect(formatsChip(project('stage-0', lab))?.label).toBe('Formats: 2 × 2');
});

test("a card shows the first format and +N once its formats pass the card's budget", () => {
    // "16 × 4 · 2 × 2" is 14 characters, within the budget; three formats are 22, past it.
    const two = project('stage-0', observatory, lab);
    const three = project('stage-0', observatory, lab, single);
    expect(formatsChip(two, CARD_FORMATS_CHARACTERS)).toMatchObject({
        shown: ['16 × 4', '2 × 2'],
        more: 0
    });
    expect(formatsChip(three, CARD_FORMATS_CHARACTERS)).toEqual({
        glyph: observatory,
        shown: ['16 × 4'],
        more: 2,
        label: 'Formats: 16 × 4, 2 × 2, 1 × 1'
    });
    // The budget is inclusive: exactly at it shows everything, one character fewer does not.
    expect(formatsChip(two, 14)?.more).toBe(0);
    expect(formatsChip(two, 13)?.more).toBe(1);
    // The list view has no budget.
    expect(formatsChip(three)?.shown).toEqual(['16 × 4', '2 × 2', '1 × 1']);
});
