import { isDeepStrictEqual } from 'node:util';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

import * as Y from 'yjs';

import {
    SlideProgramSchema,
    slideIntent,
    type SlideProgram,
    type SlideIntent,
    type Slide
} from '~/lib/types';

// Membership comes from the working copy. Never resurrect a deleted slide from
// an old list sent by an editor. A rename and a reorder have independent intent.
export function editIndex(
    current: Slide[],
    incoming: Slide[],
    additions: Set<string | undefined>,
    stored?: string,
    intent?: SlideIntent
) {
    const doc = new Y.Doc();
    try {
        if (stored)
            Y.applyUpdate(
                doc,
                inflateRawSync(Buffer.from(stored, 'base64'), { maxOutputLength: 8 * 1024 * 1024 })
            );
        const schema = doc.getMap<number>('schema');
        if (stored && schema.get('version') !== 1) throw Error('Unsupported slide index');
        if (!stored) schema.set('version', 1);
        const programs = doc.getMap<SlideProgram>('programs');
        const bindings = slideIntent.parse(intent ?? { names: [], order: false }).bindings ?? [];
        const names = doc.getMap<string>('names'),
            order = doc.getMap<number>('order');
        const existing = new Set(current.map((s) => s.id));
        const requested = new Set(incoming.map((s) => s.id));
        if (requested.size !== incoming.length) throw Error('Duplicate slide');
        doc.transact(() => {
            for (const id of names.keys())
                if (!existing.has(id)) {
                    names.delete(id);
                    programs.delete(id);
                    order.delete(id);
                }
            for (const id of programs.keys()) if (!existing.has(id)) programs.delete(id);
            for (const s of current) {
                if (!isDeepStrictEqual(programs.get(s.id), s.program)) {
                    if (s.program) programs.set(s.id, s.program);
                    else programs.delete(s.id);
                }
                if (names.get(s.id) !== s.name) names.set(s.id, s.name);
                if (order.get(s.id) !== s.order) order.set(s.id, s.order);
            }
            for (const s of incoming) {
                const fresh = !existing.has(s.id);
                if (fresh && s.program) programs.set(s.id, SlideProgramSchema.parse(s.program));
                if (fresh && !additions.has(s.id)) throw Error('Unknown slide');
                if (fresh || !intent || intent.names.includes(s.id)) {
                    if (names.get(s.id) !== s.name) names.set(s.id, s.name);
                }
                if (fresh || !intent || intent.order) {
                    if (order.get(s.id) !== s.order) order.set(s.id, s.order);
                }
            }
            for (const { id, before, after } of bindings) {
                if (!requested.has(id) || !names.has(id)) throw Error('Slide removed');
                const actual = programs.get(id) ?? null;
                if (isDeepStrictEqual(actual, after)) continue;
                if (!isDeepStrictEqual(actual, before))
                    throw Error('Background changed on another editor');
                if (after) programs.set(id, after);
                else programs.delete(id);
            }
        });
        const slides = [...names]
            .map(([id, name]) => ({
                id,
                name,
                order: order.get(id)!,
                ...(programs.has(id) ? { program: programs.get(id) } : {})
            }))
            .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
        slides.forEach((slide, i) => {
            if (slide.order !== i) {
                slide.order = i;
                order.set(slide.id, i);
            }
        });
        return { slides, update: deflateRawSync(Y.encodeStateAsUpdate(doc)).toString('base64') };
    } finally {
        doc.destroy();
    }
}
