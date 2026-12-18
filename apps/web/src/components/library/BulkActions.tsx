import { Button } from '@repo/ui/components/button';
import { Checkbox } from '@repo/ui/components/checkbox';
import {
    Sheet,
    SheetBody,
    SheetContent,
    SheetDescription,
    SheetFooter,
    SheetHeader,
    SheetTitle
} from '@repo/ui/components/sheet';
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

type Mode = Exclude<BulkAction['type'], 'undo'>;
const titles: Record<Mode, string> = {
    collection: 'Collections',
    label: 'Labels',
    metadata: 'Metadata',
    access: 'Add access',
    archive: 'Archive',
    restore: 'Restore'
};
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
        <div
            role="region"
            aria-label="Selection"
            className="sticky top-3 z-20 flex flex-wrap items-center gap-3 rounded-box border border-line-2 bg-raised px-3 py-2 text-ui shadow-pop"
        >
            <strong className="font-medium">
                {all ? 'All ' + count + ' matching' : count + ' selected'}
            </strong>
            {(all || total > ids.size) && (
                <button
                    className="text-accent-text underline-offset-3 hover:underline"
                    onClick={() => setAll(!all)}
                >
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
                <Button variant="outline" key={m} onClick={() => setMode(m)}>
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
            <Button variant="ghost" onClick={() => change(new Set())}>
                Clear
            </Button>
            {mode && (
                <Sheet
                    open
                    onOpenChange={(open) => {
                        if (!open) close();
                    }}
                >
                    <SheetContent size="md">
                        <SheetHeader closeLabel={progress ? null : 'Close'}>
                            <SheetTitle>
                                {complete ? 'Done' : action ? 'Check, then apply' : titles[mode]}
                            </SheetTitle>
                            <SheetDescription className="text-ui">
                                {all ? 'All ' + count + ' matching projects' : count + ' selected'}
                            </SheetDescription>
                        </SheetHeader>
                        {progress ? (
                            <>
                                <SheetBody>
                                    <output aria-live="polite">{progress}</output>
                                </SheetBody>
                                <SheetFooter>
                                    <Button
                                        variant="outline"
                                        onClick={() => {
                                            stop.current = true;
                                        }}
                                    >
                                        Stop after this batch
                                    </Button>
                                </SheetFooter>
                            </>
                        ) : !action ? (
                            <form
                                className="contents"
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
                                <SheetBody className="gap-5">
                                    {(mode === 'label' || mode === 'collection') && (
                                        <>
                                            {mode === 'label' ? (
                                                <LabelPicker items={items} />
                                            ) : (
                                                <label className="grid gap-1.5 text-ui font-medium">
                                                    Collection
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
                                                <p className="text-text-2">
                                                    Create a {mode} from the side panel first.
                                                </p>
                                            )}
                                            <label className="flex items-center gap-3">
                                                <Checkbox name="remove" /> Remove instead of adding
                                            </label>
                                        </>
                                    )}
                                    {mode === 'metadata' && (
                                        <>
                                            <label className="grid gap-1.5 text-ui font-medium">
                                                Replace
                                                <select className={field} name="field">
                                                    <option value="description">Description</option>
                                                    <option value="authorOrganisation">
                                                        Organisation
                                                    </option>
                                                    <option value="tags">Public tags</option>
                                                </select>
                                            </label>
                                            <label className="grid gap-1.5 text-ui font-medium">
                                                New value
                                                <textarea
                                                    className={field}
                                                    name="value"
                                                    maxLength={3000}
                                                />
                                            </label>
                                            <p className="text-text-2">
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
                                            <p className="text-text-2">
                                                Existing collaborators keep their current role.
                                            </p>
                                        </>
                                    )}
                                    {mode === 'archive' && (
                                        <p>
                                            Archived projects leave the Gallery. Projects used in
                                            signage are skipped.
                                        </p>
                                    )}
                                </SheetBody>
                                <SheetFooter>
                                    <Button variant="outline" type="button" onClick={close}>
                                        Cancel
                                    </Button>
                                    <Button type="submit">Check changes</Button>
                                </SheetFooter>
                            </form>
                        ) : (
                            <>
                                <SheetBody className="gap-4">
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
                                    <ul className="divide-y divide-line">
                                        {results.map((r) => (
                                            <li key={r.id} className="py-2 wrap-anywhere">
                                                {r.name}{' '}
                                                {r.reason && (
                                                    <span className="text-text-2">
                                                        · {r.reason}
                                                    </span>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                </SheetBody>
                                <SheetFooter>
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
                                </SheetFooter>
                            </>
                        )}
                    </SheetContent>
                </Sheet>
            )}
        </div>
    );
}
