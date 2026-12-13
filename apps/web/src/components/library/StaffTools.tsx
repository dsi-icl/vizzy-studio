import {
    ArchiveIcon,
    BookmarkIcon,
    FolderIcon,
    LockSimpleIcon,
    PlusIcon,
    XIcon,
    DotsThreeIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { DateDisplay } from '@repo/ui/components/date-display';
import { Dialog, DialogContent, DialogTitle, DialogClose } from '@repo/ui/components/dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import {
    labelColours,
    type Definition,
    type StaffFilters,
    type StaffRow
} from '~/lib/projectLibrary';
import { $editLibrary, $libraryDetail } from '~/server/projectLibrary.fns';

import { Collaborators } from './Collaborators';
import { field, Publication } from './ProjectLibrary';

const colours = {
    green: 'bg-emerald-500',
    blue: 'bg-sky-500',
    amber: 'bg-amber-500',
    purple: 'bg-purple-500',
    red: 'bg-rose-500',
    grey: 'bg-zinc-400'
};
export const caption = 'font-mono text-[11px] uppercase tracking-widest text-muted-foreground';
export const popup = 'w-[min(94vw,440px)] max-h-[90vh] overflow-auto p-6 space-y-4 text-sm';
export function Labels({ items, row }: { items: Definition[]; row: StaffRow }) {
    return (
        <div className="flex flex-wrap gap-1">
            {items.map(
                (l) =>
                    l.kind === 'label' &&
                    row.labels.includes(l.id) && (
                        <span
                            key={l.id}
                            className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs wrap-anywhere"
                        >
                            <span className={'size-2 shrink-0 rounded-full ' + colours[l.colour]} />
                            {l.name}
                        </span>
                    )
            )}
        </div>
    );
}

function useEdit(done?: () => void) {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (data: Parameters<typeof $editLibrary>[0]['data']) => $editLibrary({ data }),
        onSuccess: async () => {
            await client.invalidateQueries({ queryKey: ['staffLibrary'] });
            done?.();
            toast.success('Library updated');
        },
        onError: (e) => toast.error(e.message)
    });
}
type Common = {
    items: Definition[];
    filters: StaffFilters;
    set: (f: StaffFilters) => void;
    email: string;
};
export type Editor = Definition['kind'] | Definition;
export function Sidebar({
    items,
    filters: f,
    set,
    email,
    edit
}: Common & { edit: (e: Editor) => void }) {
    const row =
        'flex w-full gap-2 items-center rounded-md px-2 py-2 text-left text-[13px] hover:bg-muted aria-pressed:bg-muted aria-pressed:font-semibold';
    function group(kind: Definition['kind'], parent?: string, depth = 0): React.ReactNode {
        return items
            .filter(
                (d) =>
                    d.kind === kind &&
                    (d.kind !== 'collection' || (d.parent ?? undefined) === parent)
            )
            .map((d) => {
                const active =
                    d.kind === 'label'
                        ? f.label === d.id
                        : d.kind === 'collection'
                          ? f.collection === d.id
                          : false;
                return (
                    <div key={d.id}>
                        <div
                            className="flex items-center"
                            style={{ paddingLeft: Math.min(depth, 4) * 10 }}
                        >
                            <button
                                className={row + ' min-w-0'}
                                aria-pressed={active}
                                onClick={() =>
                                    set(
                                        d.kind === 'view'
                                            ? d.filters
                                            : { ...f, [d.kind]: active ? undefined : d.id }
                                    )
                                }
                            >
                                {d.kind === 'collection' ? (
                                    <FolderIcon className="shrink-0" size={16} />
                                ) : d.kind === 'view' ? (
                                    <BookmarkIcon className="shrink-0" size={16} />
                                ) : (
                                    <span
                                        className={
                                            'size-2 shrink-0 rounded-full ' + colours[d.colour]
                                        }
                                    />
                                )}
                                <span className="truncate" title={d.name}>
                                    {d.name}
                                </span>
                                {d.kind === 'view' && !d.shared && (
                                    <LockSimpleIcon className="shrink-0" />
                                )}
                            </button>
                            {(d.kind !== 'view' || d.creator === email) && (
                                <button
                                    className="rounded p-1 hover:bg-muted"
                                    aria-label={'Manage ' + d.name}
                                    onClick={() => edit(d)}
                                >
                                    <DotsThreeIcon size={16} />
                                </button>
                            )}
                        </div>
                        {kind === 'collection' && group(kind, d.id, depth + 1)}
                    </div>
                );
            });
    }
    return (
        <aside className="space-y-1 border-b pb-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-16rem)] lg:w-52 lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0 lg:pr-4">
            <button
                className={row}
                aria-pressed={!f.archived && !f.collection && !f.label}
                onClick={() => set({})}
            >
                <FolderIcon size={16} />
                All active
            </button>
            <button
                className={row}
                aria-pressed={!!f.archived}
                onClick={() => set({ archived: true })}
            >
                <ArchiveIcon size={16} />
                Archived
            </button>
            {(['collection', 'view', 'label'] as const).map((k, j) => (
                <div key={k} className="mt-4 border-t border-dashed pt-3">
                    <div className={caption + ' flex items-center justify-between pl-2'}>
                        {['Collections', 'Saved views', 'Labels'][j]}
                        <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={'Add ' + k}
                            onClick={() => edit(k)}
                        >
                            <PlusIcon />
                        </Button>
                    </div>
                    {group(k)}
                    {k === 'collection' && (
                        <button
                            className={row + ' text-muted-foreground'}
                            aria-pressed={f.collection === 'none'}
                            onClick={() =>
                                set({
                                    ...f,
                                    collection: f.collection === 'none' ? undefined : 'none'
                                })
                            }
                        >
                            <FolderIcon size={16} />
                            Uncategorised
                        </button>
                    )}
                    {!items.some((i) => i.kind === k) && k !== 'collection' && (
                        <button
                            className="p-2 text-xs text-muted-foreground hover:underline"
                            onClick={() => edit(k)}
                        >
                            {k === 'view' ? 'Save current filters' : 'Create a label'}
                        </button>
                    )}
                </div>
            ))}
            <p className="flex items-center gap-2 px-2 pt-6 text-xs text-muted-foreground">
                <LockSimpleIcon /> Admins & operators
            </p>
        </aside>
    );
}
export function DefinitionDialog({
    editor,
    close,
    filters,
    items,
    set
}: Common & { editor: Editor; close: () => void }) {
    const existing = typeof editor === 'string' ? null : editor;
    const kind = typeof editor === 'string' ? editor : editor.kind;
    const [remove, confirm] = useState(false);
    const edit = useEdit(() => {
        if (remove) set({});
        close();
    });
    return (
        <Dialog
            open
            onOpenChange={(v) => {
                if (!v) close();
            }}
        >
            <DialogContent className={popup}>
                <DialogTitle>
                    {remove ? 'Remove' : existing ? 'Manage' : kind === 'view' ? 'Save' : 'New'}{' '}
                    {kind}
                </DialogTitle>
                <form
                    className="grid gap-4"
                    onSubmit={(e) => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        const name = (data.get('name') as string | null)?.trim() ?? '';
                        if (existing)
                            edit.mutate(
                                remove
                                    ? { action: 'remove', id: existing.id }
                                    : { action: 'rename', id: existing.id, name }
                            );
                        else
                            edit.mutate({
                                action: 'create',
                                item:
                                    kind === 'view'
                                        ? { kind, name, filters, shared: data.has('shared') }
                                        : kind === 'label'
                                          ? {
                                                kind,
                                                name,
                                                colour: data.get(
                                                    'colour'
                                                ) as (typeof labelColours)[number]
                                            }
                                          : {
                                                kind,
                                                name,
                                                parent: (data.get('parent') as string) || undefined
                                            }
                            });
                    }}
                >
                    {remove ? (
                        <p>
                            Remove “{existing?.name}” from the library? Projects will be kept. Child
                            collections move to the top level.
                        </p>
                    ) : (
                        <>
                            <label className="grid gap-1">
                                Name
                                <input
                                    required
                                    maxLength={80}
                                    name="name"
                                    className={field}
                                    defaultValue={existing?.name}
                                />
                            </label>
                            {!existing && kind === 'view' && (
                                <label>
                                    <input type="checkbox" name="shared" /> Share these filters with
                                    admins and operators
                                </label>
                            )}
                            {!existing && kind === 'label' && (
                                <label className="grid gap-1">
                                    Colour
                                    <select className={field} name="colour">
                                        {labelColours.map((c) => (
                                            <option key={c}>{c}</option>
                                        ))}
                                    </select>
                                </label>
                            )}
                            {!existing && kind === 'collection' && (
                                <label className="grid gap-1">
                                    Parent collection
                                    <select className={field} name="parent">
                                        <option value="">Top level</option>
                                        {items
                                            .filter((i) => i.kind === 'collection')
                                            .map((c) => (
                                                <option key={c.id} value={c.id}>
                                                    {c.name}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                            )}
                        </>
                    )}
                    <div className="flex justify-end gap-2">
                        {existing && !remove && (
                            <Button
                                type="button"
                                variant="destructive"
                                onClick={() => confirm(true)}
                            >
                                Remove…
                            </Button>
                        )}
                        <DialogClose className="px-2">Cancel</DialogClose>
                        <Button type="submit" disabled={edit.isPending}>
                            {remove ? 'Confirm removal' : 'Save'}
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}

export function ProjectDrawer({
    row,
    items,
    close,
    email,
    admin
}: {
    row: StaffRow;
    items: Definition[];
    close: () => void;
    email: string;
    admin: boolean;
}) {
    const { data, error } = useQuery({
        queryKey: ['staffLibrary', email, 'detail', row.id],
        queryFn: () => $libraryDetail({ data: row.id })
    });
    const [editing, setEditing] = useState(false);
    const edit = useEdit();
    const [note, setNote] = useState<string>();
    return (
        <Dialog
            open
            onOpenChange={(v) => {
                if (!v) close();
            }}
        >
            <DialogContent className="top-0 right-0 left-auto h-dvh w-[min(100vw,450px)] translate-x-0 translate-y-0 space-y-5 overflow-y-auto rounded-none p-7 text-sm wrap-anywhere">
                <div className="flex items-center justify-between border-b pb-4">
                    <span className={caption}>Project details</span>
                    <DialogClose aria-label="Close project">
                        <XIcon size={18} />
                    </DialogClose>
                </div>
                <div>
                    <DialogTitle className="text-xl">{row.name}</DialogTitle>
                    {row.authorOrganisation}
                </div>
                {error ? (
                    <p role="alert">{error.message}</p>
                ) : !data ? (
                    <p>Loading…</p>
                ) : (
                    <>
                        <p className="text-muted-foreground">{data.description}</p>
                        <div className="flex flex-wrap gap-2">
                            {data.tags.map((t) => (
                                <span className="rounded bg-muted px-2 py-1 text-xs" key={t}>
                                    {t}
                                </span>
                            ))}
                        </div>
                        <dl className="grid grid-cols-[auto_1fr] gap-3 border-y py-5 [&_dd]:text-right [&_dt]:text-muted-foreground">
                            <dt>Default stage</dt>
                            <dd>
                                {data.stage} · <Publication row={row} />
                            </dd>
                            <dt>Visibility</dt>
                            <dd>{row.visibility}</dd>
                            <dt>Owners</dt>
                            <dd>{row.owners.join(', ') || 'Unassigned'}</dd>
                            <dt>Created by</dt>
                            <dd>{data.createdBy}</dd>
                            <dt>Created</dt>
                            <dd>
                                <DateDisplay value={row.createdAt} />
                            </dd>
                            <dt>Updated</dt>
                            <dd>
                                <DateDisplay value={row.updatedAt} />
                            </dd>
                            <dt>Signage slideshows</dt>
                            <dd>{data.signage}</dd>
                        </dl>
                        <div className="flex flex-wrap gap-2">
                            <Button variant="outline" onClick={() => setEditing(true)}>
                                Edit collaborators
                            </Button>
                            {!row.archived &&
                                (admin ||
                                    data.createdBy === email ||
                                    data.collaborators.some((c) => c.email === email)) && (
                                    <Button
                                        nativeButton={false}
                                        render={
                                            <Link
                                                to="/quarry/projects/$projectId"
                                                params={{ projectId: row.id }}
                                            />
                                        }
                                    >
                                        Open project ↗
                                    </Button>
                                )}
                        </div>
                        <div className="space-y-3 border-t border-dashed pt-5">
                            <div className={caption + ' flex items-center gap-2'}>
                                <LockSimpleIcon /> Admins & operators only
                            </div>
                            <p>
                                Collections ·{' '}
                                {items
                                    .filter((c) => row.collections.includes(c.id))
                                    .map((c) => c.name)
                                    .join(', ') || 'Uncategorised'}
                            </p>
                            <Labels items={items} row={row} />
                            <label className="grid gap-2">
                                Internal note
                                <textarea
                                    className={field}
                                    rows={4}
                                    maxLength={3000}
                                    value={note ?? data.note}
                                    onChange={(e) => setNote(e.target.value)}
                                />
                            </label>
                            <Button
                                size="sm"
                                disabled={
                                    note === undefined || note === data.note || edit.isPending
                                }
                                onClick={() =>
                                    edit.mutate({ action: 'note', id: row.id, note: note ?? '' })
                                }
                            >
                                Save note
                            </Button>
                        </div>
                        {editing && (
                            <Collaborators
                                project={{ ...row, ...data }}
                                closeEditor={() => setEditing(false)}
                            />
                        )}
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}
