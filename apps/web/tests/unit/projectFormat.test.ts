import { expect, test } from 'bun:test';

import { CreateProjectInput } from '../../src/lib/projectInput';

// Decision 104: a project starts from one of the facility's wall formats; none is title-only.
test('creating a project needs a wall format as well as a name', () => {
    const layout = { columns: 4, rows: 2, screenWidth: 1920, screenHeight: 1080 };
    expect(CreateProjectInput.safeParse({ name: 'Ocean heat', layout }).success).toBe(true);
    const titleOnly = CreateProjectInput.safeParse({ name: 'Ocean heat' });
    expect(titleOnly.success).toBe(false);
    expect(titleOnly.error?.issues).toMatchObject([{ path: ['layout'] }]);
});
