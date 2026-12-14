import { isDeepStrictEqual } from 'node:util';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

import type { CommitDocument } from '@repo/db/documents';

import { historyKey } from './canvas';
import { editIndex } from './slideIndex';

type Rows = CommitDocument['content']['slides'];
type Checkpoint = { slideId: string; fingerprint: string; update: string };
type Head = {
    content: { slides: Rows };
    checkpoints: Checkpoint[];
    history?: string;
    indexUpdate?: string;
};
type Edit = {
    actor: string;
    redo: boolean;
    order?: [string[], string[]];
    names: [string, string, string][];
    programs: [string, Rows[number]['program'] | null, Rows[number]['program'] | null][];
    added: Rows;
    removed: Rows;
    checkpoints: Checkpoint[];
};
function read(value?: string): Edit[] {
    return value
        ? JSON.parse(
              inflateRawSync(Buffer.from(value, 'base64'), {
                  maxOutputLength: 8 * 1024 * 1024
              }).toString()
          )
        : [];
}
function encode(edits: Edit[]) {
    while (edits.length) {
        const raw = Buffer.from(JSON.stringify(edits));
        if (raw.length <= 8 * 1024 * 1024) {
            const data = deflateRawSync(raw);
            if (data.length <= 768 * 1024) return data.toString('base64');
        }
        edits.splice(0, Math.ceil(edits.length / 8));
    }
    return '';
}
const ids = (rows: Rows) => [...rows].sort((a, b) => a.order - b.order).map((row) => row.id);
export function recordSlides(head: Head, next: Rows, email?: string) {
    if (!email) return head.history;
    const actor = historyKey(email);
    const rows = head.content.slides;
    const before = new Map(rows.map((s) => [s.id, s]));
    const after = new Map(next.map((s) => [s.id, s]));
    const order = ids(rows),
        newOrder = ids(next);
    const edit: Edit = {
        actor,
        redo: false,
        names: [],
        programs: [],
        added: [],
        removed: [],
        checkpoints: []
    };
    if (!isDeepStrictEqual(order, newOrder)) edit.order = [order, newOrder];
    for (const s of next) {
        const old = before.get(s.id);
        if (!old) edit.added.push(s);
        else {
            if (old.name !== s.name) edit.names.push([s.id, old.name, s.name]);
            if (!isDeepStrictEqual(old.program ?? null, s.program ?? null))
                edit.programs.push([s.id, old.program ?? null, s.program ?? null]);
        }
    }
    if (!edit.order && !edit.names.length && !edit.programs.length) return head.history;
    edit.removed = rows.filter((s) => !after.has(s.id));
    edit.checkpoints = head.checkpoints.filter((c) => !after.has(c.slideId));
    let n = 0;
    const edits = read(head.history)
        .reverse()
        .filter((e) => e.actor !== actor || (!e.redo && ++n < 100))
        .reverse();
    return encode([...edits, edit]);
}
export function discardSlideConflict(head: Head, email: string, direction: 'undo' | 'redo') {
    const actor = historyKey(email),
        edits = read(head.history);
    for (let i = edits.length - 1; i >= 0; i--) {
        if (edits[i].actor === actor && edits[i].redo === (direction === 'redo')) {
            edits.splice(i, 1);
            break;
        }
    }
    return encode(edits);
}
export function replaySlides(head: Head, email: string, direction: 'undo' | 'redo') {
    const actor = historyKey(email),
        redo = direction === 'redo';
    const edits = read(head.history);
    let index = edits.length - 1;
    while (index >= 0 && (edits[index].actor !== actor || edits[index].redo !== redo)) index--;
    if (index < 0) return 'empty';
    const [edit] = edits.splice(index, 1);
    const current = head.content.slides;
    const rows = new Map(current.map((s) => [s.id, { ...s }]));
    if (edit.order && !isDeepStrictEqual(ids(current), edit.order[redo ? 0 : 1])) return 'conflict';
    const remove = redo ? edit.removed : edit.added;
    const restore = redo ? edit.added : edit.removed;
    for (const row of remove) {
        if (!isDeepStrictEqual(rows.get(row.id), row)) return 'conflict';
        rows.delete(row.id);
    }
    for (const row of restore) {
        if (rows.has(row.id)) return 'conflict';
        rows.set(row.id, row);
    }
    for (const [id, a, b] of edit.names) {
        const row = rows.get(id);
        if (!row || row.name !== (redo ? a : b)) return 'conflict';
        row.name = redo ? b : a;
    }
    for (const [id, a, b] of edit.programs) {
        const row = rows.get(id);
        if (!row || !isDeepStrictEqual(row.program ?? null, redo ? a : b)) return 'conflict';
        const program = redo ? b : a;
        if (program) row.program = program;
        else delete row.program;
    }
    if (!rows.size) return 'conflict';
    const order = edit.order?.[redo ? 1 : 0] ?? ids(current);
    const slides = order.map((id, i) => ({ ...rows.get(id)!, order: i }));
    const checkpoints = [
        ...head.checkpoints.filter((c) => rows.has(c.slideId)),
        ...edit.checkpoints.filter((c) => restore.some((s) => s.id === c.slideId))
    ];
    edit.checkpoints = head.checkpoints.filter((c) => !rows.has(c.slideId));
    edit.redo = !redo;
    const { slides: metadata, update } = editIndex(slides, slides, new Set(), head.indexUpdate);
    return { slides, metadata, update, checkpoints, history: encode([...edits, edit]) };
}
