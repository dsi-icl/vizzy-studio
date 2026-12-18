import {
    ArchiveIcon,
    BookmarkIcon,
    DotsThreeIcon,
    FolderIcon,
    FunnelIcon,
    LockSimpleIcon,
    PlusIcon,
    SquaresFourIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Checkbox } from '@repo/ui/components/checkbox';
import { DateDisplay } from '@repo/ui/components/date-display';
import {
    Dialog,
    DialogBody,
    DialogClose,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { ErrorNotice } from '@repo/ui/components/feedback';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import {
    Sheet,
    SheetBody,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle
} from '@repo/ui/components/sheet';
import { Textarea } from '@repo/ui/components/textarea';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import {
    reviewLabels,
    selectedLabels,
    toggleLabel,
    type Definition,
    type StaffFilters,
    type StaffRow
} from '~/lib/projectLibrary';
import { $timeline } from '~/server/operations.fns';
import { $editLibrary, $libraryDetail } from '~/server/projectLibrary.fns';

import { glyphSize } from '../operations/walls';
import { SkeletonRows } from './AdminFeedback';
import { Collaborators } from './Collaborators';
import { LabelDot, LabelManager } from './LabelManager';
import { Publication } from './ProjectLibrary';

const caption = 'text-ui font-semibold text-text-2';
export function Labels({ items, row }: { items: Definition[]; row: StaffRow }) {
    return (
        <div className="flex flex-wrap gap-1">
            {items.map(
                (l) =>
                    l.kind === 'label' &&
                    row.labels.includes(l.id) && (
                        <span
                            key={l.id}
                            className="inline-flex items-center gap-1.5 rounded-ctl border border-line-2 px-2 py-0.5 text-ui wrap-anywhere"
                        >
                            <LabelDot colour={l.colour} />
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
    drop,
    edit,
    counts
}: Common & {
    drop: (id: string, collection: string) => void;
    edit: (e: Editor) => void;
    counts?: Record<keyof typeof reviewLabels, number>;
}) {
    const row =
        'flex min-h-9 w-full items-center gap-2 rounded-ctl px-2 text-left text-ui text-text-2 outline-accent hover:bg-hover hover:text-text focus-visible:outline-2 aria-pressed:bg-press aria-pressed:font-medium aria-pressed:text-text';
    function group(
        kind: Definition['kind'],
        parent?: string,
        depth = 0,
        smart = false
    ): React.ReactNode {
        return items
            .filter(
                (d) =>
                    d.kind === kind &&
                    (d.kind !== 'view' || !!d.smart === smart) &&
                    (d.kind !== 'collection' || (d.parent ?? undefined) === parent)
            )
            .map((d) => {
                const active =
                    d.kind === 'label'
                        ? selectedLabels(f).includes(d.id)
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
                                className={
                                    row +
                                    ' min-w-0 data-[over=true]:bg-accent-bg data-[over=true]:ring-1 data-[over=true]:ring-accent'
                                }
                                onDragOver={(e) => {
                                    if (
                                        d.kind === 'collection' &&
                                        e.dataTransfer.types.includes('application/x-vizzy-project')
                                    ) {
                                        e.preventDefault();
                                        e.currentTarget.dataset.over = 'true';
                                    }
                                }}
                                onDragLeave={(e) => delete e.currentTarget.dataset.over}
                                onDrop={(e) => {
                                    delete e.currentTarget.dataset.over;
                                    const id = e.dataTransfer.getData(
                                        'application/x-vizzy-project'
                                    );
                                    if (d.kind === 'collection' && id) {
                                        e.preventDefault();
                                        drop(id, d.id);
                                    }
                                }}
                                aria-pressed={active}
                                onClick={() =>
                                    set(
                                        d.kind === 'view'
                                            ? d.filters
                                            : d.kind === 'label'
                                              ? toggleLabel(f, d.id)
                                              : { ...f, [d.kind]: active ? undefined : d.id }
                                    )
                                }
                            >
                                {d.kind === 'collection' ? (
                                    <FolderIcon className="shrink-0" size={16} />
                                ) : d.kind === 'view' && d.smart ? (
                                    <FunnelIcon className="shrink-0" size={16} />
                                ) : d.kind === 'view' ? (
                                    <BookmarkIcon className="shrink-0" size={16} />
                                ) : (
                                    <LabelDot colour={d.colour} />
                                )}
                                <span className="truncate" title={d.name}>
                                    {d.name}
                                </span>
                                {d.kind === 'view' && !d.shared && (
                                    <LockSimpleIcon
                                        className="ml-auto shrink-0"
                                        aria-label="Only you"
                                    />
                                )}
                            </button>
                            {(d.kind !== 'view' || d.creator === email) && (
                                <button
                                    className="grid size-8 shrink-0 place-items-center rounded-ctl text-text-2 outline-accent hover:bg-hover hover:text-text focus-visible:outline-2"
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
        <nav
            aria-label="Library views"
            className="flex flex-col gap-0.5 border-b border-line pb-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-8rem)] lg:w-56 lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0 lg:pr-4"
        >
            <button
                className={row}
                aria-pressed={
                    !f.archived &&
                    !f.project &&
                    !f.review &&
                    !f.collection &&
                    !selectedLabels(f).length
                }
                onClick={() => set({})}
            >
                <SquaresFourIcon size={16} />
                All projects
            </button>
            <button
                className={row}
                aria-pressed={!!f.archived}
                onClick={() => set({ archived: true })}
            >
                <ArchiveIcon size={16} />
                Archived
            </button>
            <p className={caption + ' mt-4 px-2 pb-1'}>Review</p>
            {(Object.keys(reviewLabels) as (keyof typeof reviewLabels)[]).map((key) => (
                <button
                    key={key}
                    className={row}
                    aria-pressed={f.review === key}
                    onClick={() => set(f.review === key ? {} : { review: key })}
                >
                    <span className="min-w-0 flex-1 truncate">{reviewLabels[key]}</span>
                    <span className="font-mono text-text-3 tabular-nums">
                        {counts ? counts[key] : ''}
                    </span>
                </button>
            ))}
            {items.some((d) => d.kind === 'view' && d.smart) && (
                <div className="mt-4 flex flex-col gap-0.5">
                    <p className={caption + ' px-2 pb-1'}>Smart collections</p>
                    {group('view', undefined, 0, true)}
                </div>
            )}
            {(['collection', 'view', 'label'] as const).map((k, j) => (
                <div key={k} className="mt-4 flex flex-col gap-0.5">
                    <div className={caption + ' flex items-center justify-between pl-2'}>
                        {['Collections', 'Saved views', 'Labels'][j]}
                        <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={['New collection', 'Save view', 'New label'][j]}
                            onClick={() => edit(k)}
                        >
                            <PlusIcon />
                        </Button>
                    </div>
                    {group(k)}
                    {k === 'collection' && (
                        <button
                            className={row}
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
                            className="px-2 py-1 text-left text-ui text-text-3 hover:text-text hover:underline"
                            onClick={() => edit(k)}
                        >
                            {k === 'view' ? 'Save current filters' : 'Create a label'}
                        </button>
                    )}
                </div>
            ))}
            <p className="flex items-center gap-2 px-2 pt-6 text-ui text-text-3">
                <LockSimpleIcon /> Seen by staff only
            </p>
        </nav>
    );
}
export function DefinitionDialog({
    editor,
    close,
    filters,
    items,
    set
}: Common & { editor: Editor; close: () => void }) {
    const [current, choose] = useState(typeof editor === 'string' ? undefined : editor);
    const existing = current;
    const kind = typeof editor === 'string' ? editor : editor.kind;
    const [smart, toggleSmart] = useState(false);
    const [remove, confirm] = useState(false);
    const edit = useEdit(() => {
        if (remove) set({});
        close();
    });
    if (kind === 'label')
        return (
            <LabelManager
                items={items}
                initial={existing?.kind === 'label' ? existing : undefined}
                close={close}
                removed={(id) => {
                    if (selectedLabels(filters).includes(id)) set(toggleLabel(filters, id));
                }}
            />
        );
    const title = remove
        ? 'Remove ' + kind
        : existing
          ? 'Manage ' + kind
          : kind === 'view'
            ? 'Save view'
            : 'New collection';
    return (
        <Dialog
            open
            onOpenChange={(v) => {
                if (!v) close();
            }}
        >
            <DialogContent size="sm">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                </DialogHeader>
                <form
                    key={existing?.id ?? 'new'}
                    className="contents"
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
                                    kind === 'collection' && smart
                                        ? { kind: 'view', name, filters, shared: true, smart: true }
                                        : kind === 'view'
                                          ? { kind, name, filters, shared: data.has('shared') }
                                          : {
                                                kind,
                                                name,
                                                parent: (data.get('parent') as string) || undefined
                                            }
                            });
                    }}
                >
                    <DialogBody className="flex flex-col gap-5">
                        {kind === 'collection' && !remove && (
                            <div
                                role="group"
                                aria-label="Collection"
                                className="flex max-h-44 flex-col gap-0.5 overflow-y-auto rounded-ctl border border-line-2 p-1"
                            >
                                <button
                                    type="button"
                                    className={pick}
                                    aria-pressed={!existing}
                                    onClick={() => choose(undefined)}
                                >
                                    <PlusIcon /> New collection
                                </button>
                                {items
                                    .filter((i) => i.kind === 'collection')
                                    .map((i) => (
                                        <button
                                            type="button"
                                            key={i.id}
                                            className={pick}
                                            aria-pressed={existing?.id === i.id}
                                            onClick={() => choose(i)}
                                        >
                                            <span className="truncate">
                                                {i.kind === 'collection' && i.parent
                                                    ? items.find((p) => p.id === i.parent)?.name +
                                                      ' / '
                                                    : ''}
                                                {i.name}
                                            </span>
                                        </button>
                                    ))}
                            </div>
                        )}
                        {remove ? (
                            <p>
                                Remove “{existing?.name}” from the library? Its projects stay.
                                {kind === 'collection' &&
                                    ' Collections inside it move to the top level.'}
                            </p>
                        ) : (
                            <>
                                <Field id="definition-name" label="Name">
                                    <Input
                                        id="definition-name"
                                        required
                                        maxLength={80}
                                        name="name"
                                        defaultValue={existing?.name}
                                    />
                                </Field>
                                {!existing && kind === 'view' && (
                                    <label className="flex items-start gap-3">
                                        <Checkbox name="shared" className="mt-0.5" />
                                        <span>
                                            Share with staff
                                            <span className="block text-ui text-text-2">
                                                Otherwise only you see this view.
                                            </span>
                                        </span>
                                    </label>
                                )}
                                {!existing && kind === 'collection' && (
                                    <label className="flex items-start gap-3">
                                        <Checkbox
                                            className="mt-0.5"
                                            checked={smart}
                                            onCheckedChange={(v) => toggleSmart(v)}
                                        />
                                        <span>
                                            Smart collection
                                            <span className="block text-ui text-text-2">
                                                Keeps the current filters. Its projects update by
                                                themselves, within each person’s access.
                                            </span>
                                        </span>
                                    </label>
                                )}
                                {!existing && !smart && kind === 'collection' && (
                                    <Field id="definition-parent" label="Inside">
                                        <select
                                            id="definition-parent"
                                            className="h-control rounded-ctl border border-line-2 bg-field px-2.5 text-ui text-text outline-accent focus-visible:outline-2"
                                            name="parent"
                                        >
                                            <option value="">Top level</option>
                                            {items
                                                .filter((i) => i.kind === 'collection')
                                                .map((c) => (
                                                    <option key={c.id} value={c.id}>
                                                        {c.name}
                                                    </option>
                                                ))}
                                        </select>
                                    </Field>
                                )}
                            </>
                        )}
                    </DialogBody>
                    <DialogFooter>
                        {existing && !remove && (
                            <Button
                                type="button"
                                variant="destructive"
                                className="mr-auto"
                                onClick={() => confirm(true)}
                            >
                                Remove
                            </Button>
                        )}
                        <DialogClose render={<Button variant="outline" type="button" />}>
                            Cancel
                        </DialogClose>
                        <Button
                            type="submit"
                            variant={remove ? 'destructive' : 'default'}
                            disabled={edit.isPending}
                        >
                            {remove ? 'Remove ' + kind : existing ? 'Rename' : 'Save'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

const pick =
    'flex min-h-9 w-full items-center gap-2 rounded-ctl px-2 text-left text-ui hover:bg-hover aria-pressed:bg-press aria-pressed:font-medium';

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
    return (
        <>
            <dt className="text-text-2">{term}</dt>
            <dd className="min-w-0 text-right wrap-anywhere">{children}</dd>
        </>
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
    const { data, error, refetch } = useQuery({
        queryKey: ['staffLibrary', email, 'detail', row.id],
        queryFn: () => $libraryDetail({ data: row.id })
    });
    const activity = useQuery({
        queryKey: ['staffLibrary', email, admin, 'timeline', row.id],
        queryFn: () => $timeline({ data: row.id })
    });
    const [editing, setEditing] = useState(false);
    const edit = useEdit();
    const [note, setNote] = useState<string>();
    const layout = data?.madeFor;
    return (
        <Sheet
            open
            onOpenChange={(v) => {
                if (!v) close();
            }}
        >
            <SheetContent size="md">
                <SheetHeader closeLabel="Close project">
                    <SheetTitle>{row.name}</SheetTitle>
                    <SheetDescription className="truncate text-ui">
                        {row.authorOrganisation}
                    </SheetDescription>
                </SheetHeader>
                <SheetBody className="gap-6 text-body">
                    {error ? (
                        <ErrorNotice
                            title="Could not load this project"
                            body={error.message}
                            onRetry={() => void refetch()}
                        />
                    ) : !data ? (
                        <SkeletonRows rows={3} />
                    ) : (
                        <>
                            {row.hits?.map((hit) => (
                                <div
                                    key={hit.commitId + hit.slideId}
                                    className="flex flex-col gap-1 rounded-box border border-line p-3"
                                >
                                    <div className="text-ui text-text-2">
                                        {hit.imageText ? 'Image text · ' : ''}
                                        {hit.stage} · {hit.version}
                                    </div>
                                    <strong className="font-medium">{hit.title}</strong>
                                    <p className="text-text-2">{hit.snippet}</p>
                                    <div className="flex gap-4 text-ui">
                                        {!row.archived && (
                                            <Link
                                                className="underline"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                to="/quarry/view/$projectId/$commitId"
                                                params={{
                                                    projectId: row.id,
                                                    commitId: hit.commitId
                                                }}
                                                hash={'slide=' + encodeURIComponent(hit.slideId)}
                                            >
                                                Preview slide ↗
                                            </Link>
                                        )}
                                        {hit.editable && (
                                            <Link
                                                className="underline"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                to="/quarry/editor/$projectId/$commitId/$slideId"
                                                params={{
                                                    projectId: row.id,
                                                    commitId: hit.commitId,
                                                    slideId: hit.slideId
                                                }}
                                            >
                                                Open slide ↗
                                            </Link>
                                        )}
                                    </div>
                                </div>
                            ))}
                            {data.description && <p className="text-text-2">{data.description}</p>}
                            {data.tags.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                    {data.tags.map((t) => (
                                        <span
                                            className="rounded-ctl bg-hover px-2 py-0.5 text-ui"
                                            key={t}
                                        >
                                            {t}
                                        </span>
                                    ))}
                                </div>
                            )}
                            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 border-y border-line py-5">
                                <Fact term="Made for">
                                    {layout ? (
                                        <span className="inline-flex items-center gap-2">
                                            <WallGlyph
                                                wall={layout}
                                                size={glyphSize(layout, 64, 20)}
                                            />
                                            <span className="font-mono text-ui">
                                                {layout.columns} × {layout.rows} screens,{' '}
                                                {layout.screenWidth} × {layout.screenHeight}
                                            </span>
                                        </span>
                                    ) : (
                                        'Not set'
                                    )}
                                </Fact>
                                <Fact term="Publication">
                                    <Publication row={row} />
                                </Fact>
                                <Fact term="Visibility">
                                    <span className="capitalize">{row.visibility}</span>
                                </Fact>
                                <Fact term="Owners">{row.owners.join(', ') || 'Unassigned'}</Fact>
                                <Fact term="Created by">{data.createdBy}</Fact>
                                <Fact term="Created">
                                    <DateDisplay value={row.createdAt} />
                                </Fact>
                                <Fact term="Updated">
                                    <DateDisplay value={row.updatedAt} />
                                </Fact>
                                <Fact term="In signage">
                                    {data.signage
                                        ? data.signage + (data.signage === 1 ? ' loop' : ' loops')
                                        : 'None'}
                                </Fact>
                            </dl>
                            <div className="flex flex-wrap gap-3">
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
                            <section className="flex flex-col gap-3 rounded-box border border-line p-4">
                                <h3 className={caption + ' flex items-center gap-2'}>
                                    <LockSimpleIcon /> Seen by staff only
                                </h3>
                                <p>
                                    <span className="text-text-2">Collections: </span>
                                    {items
                                        .filter((c) => row.collections.includes(c.id))
                                        .map((c) => c.name)
                                        .join(', ') || 'Uncategorised'}
                                </p>
                                <Labels items={items} row={row} />
                                <Field
                                    id="project-note"
                                    label="Internal note"
                                    help={(note ?? data.note).length + ' of 3,000 characters'}
                                >
                                    <Textarea
                                        id="project-note"
                                        rows={4}
                                        maxLength={3000}
                                        value={note ?? data.note}
                                        onChange={(e) => setNote(e.target.value)}
                                    />
                                </Field>
                                <Button
                                    className="self-start"
                                    variant="outline"
                                    disabled={
                                        note === undefined || note === data.note || edit.isPending
                                    }
                                    onClick={() =>
                                        edit.mutate({
                                            action: 'note',
                                            id: row.id,
                                            note: note ?? ''
                                        })
                                    }
                                >
                                    Save note
                                </Button>
                            </section>
                            {activity.data?.length ? (
                                <section className="flex flex-col gap-3">
                                    <h3 className="text-body font-semibold">Recent activity</h3>
                                    <ol className="flex flex-col gap-3">
                                        {activity.data.map((event) => (
                                            <li
                                                className="border-l-2 border-line-2 pl-3 text-ui"
                                                key={event.id}
                                            >
                                                <div className="first-letter:uppercase">
                                                    {event.action} {event.field} · {event.outcome}
                                                </div>
                                                <div className="text-text-2">
                                                    {event.who} ·{' '}
                                                    {new Date(event.when).toLocaleString()}
                                                </div>
                                            </li>
                                        ))}
                                    </ol>
                                </section>
                            ) : null}
                            {editing && (
                                <Collaborators
                                    project={{ ...row, ...data }}
                                    closeEditor={() => setEditing(false)}
                                />
                            )}
                        </>
                    )}
                </SheetBody>
            </SheetContent>
        </Sheet>
    );
}
