import { expect, test } from 'bun:test';

import { classifyCreation, forgetCreation } from './layerCreation';
test('two simultaneous creates cannot claim the same live ID', () => {
    const layers = new Map<number, string>();
    expect(classifyCreation(layers, 5, 'a')).toBe('create');
    layers.set(5, 'first');
    expect(classifyCreation(layers, 5, 'b')).toBe('conflict');
    expect(classifyCreation(layers, 5, 'a')).toBe('retry');
    expect(classifyCreation(new Map(layers), 5, 'a')).toBe('conflict');
    forgetCreation(layers, 5);
    layers.delete(5);
    expect(classifyCreation(layers, 5, 'b')).toBe('create');
});
test('a reseed invalidates old creation identities', () => {
    const layers = new Map<number, string>();
    classifyCreation(layers, 2, 'a');
    forgetCreation(layers);
    layers.set(2, 'other');
    expect(classifyCreation(layers, 2, 'a')).toBe('conflict');
});
