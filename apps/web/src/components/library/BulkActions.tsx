import { Button } from '@repo/ui/components/button';
import { Dialog, DialogContent, DialogTitle } from '@repo/ui/components/dialog';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import {
    type BatchResult,
    type BulkAction,
    type Definition,
    type StaffFilters
} from '~/lib/projectLibrary';
import { $libraryBatch, $libraryMatchingIds } from '~/server/projectLibrary.fns';

import { LabelPicker } from './LabelManager';
import { field } from './ProjectLibrary';
import { popup } from './StaffTools';

type Mode = Exclude<BulkAction['type'], 'undo'>;
export function BulkActions({
    initialCollection,
    ids,
    all,
    setAll,
    items,
    total,
    filters,
    change,
    finish
}: {
    initialCollection?: string;
    ids: Set<string>;
    all: boolean;
    setAll: (value: boolean) => void;
    items: Definition[];
    total: number;
    filters: StaffFilters;
    change: (ids: Set<string>) => void;
    finish: () => void;
}) {
    const [mode, setMode] = useState<Mode | undefined>(
        initialCollection ? 'collection' : undefined
    );
    const [receipt, setReceipt] = useState<string>();

    const [action, setAction] = useState<BulkAction>();
    const [results, setResults] = useState<BatchResult[]>([]);
    const [complete, setComplete] = useState(false);
    const [progress, setProgress] = useState('');
    const stop = useRef(false);
    const client = useQueryClient();
    const eligible = results.filter((r) => !r.reason);
    const count = all ? total : ids.size;
    async function run(a: BulkAction, preview: boolean) {
        stop.current = false;
        setProgress('Preparing selection…');
        const operation = crypto.randomUUID();
        const collected: BatchResult[] = [];
        try {
            const targets = preview
                ? all
                    ? await $libraryMatchingIds({ data: filters })
                    : [...ids]
                : eligible.map((r) => r.id);
            for (let i = 0; i < targets.length && !stop.current; i += 50) {
                setProgress((preview ? 'Checking ' : 'Applying ') + i + ' / ' + targets.length);
                const chunk = targets.slice(i, i + 50);
                const rows = await $libraryBatch({
                    data: { action: a, operation, ids: chunk, preview }
                });
                collected.push(...rows);
            }
            if (preview) {
                if (!stop.current) {
                    setAction(a);
                    setResults(collected);
                }
            } else {
                setResults([
                    ...results.filter((r) => r.reason),
                    ...collected,
                    ...targets
                        .slice(collected.length)
                        .map((id) => ({ id, name: id, reason: 'Cancelled' }))
                ]);
            }
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not complete batch');
            if (!preview)
                setResults([
                    ...results.filter((r) => r.reason),
                    ...collected,
                    ...eligible
                        .slice(collected.length)
                        .map((r) => ({ ...r, reason: 'Unconfirmed · check before retrying' }))
                ]);
        } finally {
            if (!preview) {
                setReceipt(a.type === 'label' || a.type === 'collection' ? operation : undefined);
                setAction(a);
                setComplete(true);
                await Promise.all(
                    ['staffLibrary', 'projects', 'admin'].map((key) =>
                        client.invalidateQueries({ queryKey: [key] })
                    )
                );
            }
            setProgress('');
        }
    }
    function close() {
        if (progress) return;
        if (complete) finish();
        setMode(undefined);
        setReceipt(undefined);
        setComplete(false);
        setResults([]);
        setAction(undefined);
    }
    return (
        <div className="sticky top-3 z-20 flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2 text-xs shadow-sm">
            <strong className="px-1 font-mono">{count} selected</strong>
            {(all || total > ids.size) && (
                <button className="underline" onClick={() => setAll(!all)}>
                    {all ? 'Use manual selection' : 'Select all ' + total + ' matching'}
                </button>
            )}
            <span className="grow" />
            {(
                [
                    'collection',
                    'label',
                    'metadata',
                    'access',
                    filters.archived ? 'restore' : 'archive'
                ] as const
            ).map((m, j) => (
                <Button variant="outline" size="sm" key={m} onClick={() => setMode(m)}>
                    {
                        [
                            'Collections',
                            'Labels',
                            'Metadata',
                            'Add access',
                            filters.archived ? 'Restore' : 'Archive'
                        ][j]
                    }
                </Button>
            ))}
            <Button variant="ghost" size="sm" onClick={() => change(new Set())}>
                Clear
            </Button>
            {mode && (
                <Dialog
                    open
                    onOpenChange={(open) => {
                        if (!open) close();
                    }}
                >
                    <DialogContent className={popup}>
                        <DialogTitle>
                            {complete ? 'Results' : action ? 'Review changes' : 'Bulk action'} ·{' '}
                            {action?.type ?? mode}
                        </DialogTitle>
                        {progress ? (
                            <>
                                <output>{progress}</output>
                                <Button
                                    onClick={() => {
                                        stop.current = true;
                                    }}
                                >
                                    Stop after this batch
                                </Button>
                            </>
                        ) : !action ? (
                            <form
                                className="grid gap-4"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    const data = new FormData(e.currentTarget);
                                    const labels = data.getAll('labels') as string[];
                                    if (mode === 'label' && !labels.length) {
                                        toast.error('Choose at least one label');
                                        return;
                                    }
                                    void run(
                                        mode === 'metadata'
                                            ? {
                                                  type: mode,
                                                  field: data.get('field') as
                                                      | 'description'
                                                      | 'tags'
                                                      | 'authorOrganisation',
                                                  value: data.get('value') as string
                                              }
                                            : mode === 'access'
                                              ? {
                                                    type: mode,
                                                    email: (data.get('email') as string)
                                                        .trim()
                                                        .toLowerCase(),
                                                    role:
                                                        data.get('role') === 'editor'
                                                            ? 'editor'
                                                            : 'viewer'
                                                }
                                              : mode === 'archive' || mode === 'restore'
                                                ? { type: mode }
                                                : mode === 'label'
                                                  ? {
                                                        type: mode,
                                                        ids: labels,
                                                        remove: data.has('remove')
                                                    }
                                                  : {
                                                        type: mode,
                                                        id: data.get('id') as string,
                                                        remove: data.has('remove')
                                                    },
                                        true
                                    );
                                }}
                            >
                                <p>{count} selected projects</p>
                                {(mode === 'label' || mode === 'collection') && (
                                    <>
                                        {mode === 'label' ? (
                                            <LabelPicker items={items} />
                                        ) : (
                                            <label className="grid gap-1">
                                                Choose {mode}
                                                <select
                                                    required
                                                    className={field}
                                                    defaultValue={initialCollection}
                                                    name="id"
                                                >
                                                    <option value="">Select…</option>
                                                    {items
                                                        .filter((i) => i.kind === mode)
                                                        .map((i) => (
                                                            <option value={i.id} key={i.id}>
                                                                {i.name}
                                                            </option>
                                                        ))}
                                                </select>
                                            </label>
                                        )}
                                        {!items.some((i) => i.kind === mode) && (
                                            <p>Create a {mode} from the sidebar first.</p>
                                        )}
                                        <label>
                                            <input type="checkbox" name="remove" /> Remove instead
                                            of adding
                                        </label>
                                    </>
                                )}
                                {mode === 'metadata' && (
                                    <>
                                        <label className="grid gap-1">
                                            Replace field
                                            <select className={field} name="field">
                                                <option value="description">Description</option>
                                                <option value="authorOrganisation">
                                                    Organisation
                                                </option>
                                                <option value="tags">Public tags</option>
                                            </select>
                                        </label>
                                        <label className="grid gap-1">
                                            New value
                                            <textarea
                                                className={field}
                                                name="value"
                                                maxLength={3000}
                                            />
                                        </label>
                                        <p>
                                            This replaces the field for every eligible project.
                                            Separate tags with commas. A blank value clears the
                                            description or tags. Organisation is required.
                                        </p>
                                    </>
                                )}
                                {mode === 'access' && (
                                    <>
                                        <input
                                            className={field}
                                            required
                                            type="email"
                                            name="email"
                                            placeholder="Collaborator email"
                                            aria-label="Collaborator email"
                                        />
                                        <select className={field} name="role" aria-label="Role">
                                            <option value="viewer">Viewer</option>
                                            <option value="editor">Editor</option>
                                        </select>
                                        <p>Existing collaborators keep their current role.</p>
                                    </>
                                )}
                                {mode === 'archive' && (
                                    <p>
                                        Archived projects leave the gallery. Projects referenced in
                                        signage will be skipped.
                                    </p>
                                )}
                                <div className="flex justify-end gap-2">
                                    <Button variant="ghost" type="button" onClick={close}>
                                        Cancel
                                    </Button>
                                    <Button type="submit">Preview changes</Button>
                                </div>
                            </form>
                        ) : (
                            <>
                                <p>
                                    {action.type === 'metadata'
                                        ? 'Replace ' +
                                          action.field +
                                          ' with ' +
                                          (action.value || 'a blank value')
                                        : action.type === 'access'
                                          ? 'Add ' + action.email + ' as ' + action.role
                                          : action.type === 'label'
                                            ? (action.remove ? 'Remove ' : 'Add ') +
                                              items
                                                  .filter((i) => action.ids.includes(i.id))
                                                  .map((i) => i.name)
                                                  .join(', ')
                                            : 'id' in action
                                              ? (action.remove ? 'Remove ' : 'Add ') +
                                                items.find((i) => i.id === action.id)?.name
                                              : action.type}{' '}
                                    · {eligible.length} {complete ? 'updated' : 'eligible'} ·{' '}
                                    {results.length - eligible.length} skipped
                                </p>
                                <ul className="max-h-72 divide-y overflow-auto">
                                    {results.map((r) => (
                                        <li key={r.id} className="py-2 wrap-anywhere">
                                            {r.name}{' '}
                                            {r.reason && (
                                                <span className="text-muted-foreground">
                                                    · {r.reason}
                                                </span>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                                <div className="flex justify-end gap-2">
                                    <Button variant="outline" onClick={close}>
                                        {complete ? 'Done' : 'Cancel'}
                                    </Button>
                                    {complete && receipt && eligible.length > 0 && (
                                        <Button
                                            onClick={() =>
                                                void run(
                                                    { type: 'undo', operation: receipt },
                                                    false
                                                )
                                            }
                                        >
                                            Undo changes
                                        </Button>
                                    )}
                                    {!complete && (
                                        <Button
                                            disabled={!eligible.length}
                                            onClick={() => void run(action, false)}
                                        >
                                            Apply to {eligible.length}{' '}
                                            {eligible.length === 1 ? 'project' : 'projects'}
                                        </Button>
                                    )}
                                </div>
                            </>
                        )}
                    </DialogContent>
                </Dialog>
            )}
        </div>
    );
}
