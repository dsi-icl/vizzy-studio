import { test, expect } from 'bun:test';

import { valuesFor } from '../../src/lib/programParameters';
import { parameters } from '../../src/server/workspace/parameters';
test('slide controls accept static TS literals with typed defaults, including false and zero', () => {
    const schema = parameters(
        "export const parameters = {\n zoom:{default:2,min:0,max:10},\n live:{default:true},\n title:{default:'Hi'}\n} as const;\nexport default ()=>null",
        'test.ts'
    );
    expect(valuesFor(schema, { zoom: 0, live: false })).toEqual({
        zoom: 0,
        live: false,
        title: 'Hi'
    });
    for (const bad of [{ zoom: 99 }, { zoom: '1' }, { other: 42 }])
        expect(() => valuesFor(schema, bad)).toThrow();
    expect(() => parameters('export const parameters = compute();', 'bad.ts')).toThrow();
    expect(() =>
        parameters('export const parameters = {x:{default:0,min:2}};', 'bad.ts')
    ).toThrow();
});
