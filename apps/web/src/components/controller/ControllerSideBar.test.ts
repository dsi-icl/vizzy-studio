import { expect, test } from 'bun:test';

import { escapeMinimises } from './ControllerSideBar';

const page = (open: string[]) => ({
    querySelector: (selector: string) =>
        open.some((role) => selector.includes(`[role="${role}"]`)) ? ({} as Element) : null
});

// Final review D: Esc that closes a controller popover leaves the presentation full screen.
test('Esc minimises the Gallery presentation only when nothing else takes it', () => {
    const esc = { key: 'Escape', defaultPrevented: false };
    expect(escapeMinimises(esc, page([]))).toBe(true);
    expect(escapeMinimises(esc, page(['dialog']))).toBe(false);
    expect(escapeMinimises(esc, page(['menu']))).toBe(false);
    expect(escapeMinimises(esc, page(['listbox']))).toBe(false);
    expect(escapeMinimises({ key: 'Escape', defaultPrevented: true }, page([]))).toBe(false);
    expect(escapeMinimises({ key: 'Enter', defaultPrevented: false }, page([]))).toBe(false);
});
