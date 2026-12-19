import { expect, test } from 'bun:test';

import { formatNameFor } from '../../src/lib/projectRole';

const lab = { columns: 2, rows: 2, screenWidth: 1920, screenHeight: 1080 };
const walls = [
    { name: 'Data Observatory', layout: { ...lab, columns: 16, rows: 4 } },
    { name: 'Laboratory', layout: lab }
];

test('a new format is named after the wall it was made for, never a fixed name', () => {
    expect(formatNameFor(lab, walls)).toBe('Laboratory');
    expect(formatNameFor({ ...lab, screenWidth: 1280 }, walls)).toBe('Custom');
    expect(formatNameFor(lab, [])).toBe('Custom');
});
