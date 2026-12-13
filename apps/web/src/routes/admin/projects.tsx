import { BookmarkIcon, PlusIcon, SidebarIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useLocalStorageValue } from '@repo/ui/hooks/use-localstorage-value';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { ClientOnly, createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { BulkActions } from '~/components/library/BulkActions';
import { ExportProjects } from '~/components/library/ExportProjects';
import { ImageScan } from '~/components/library/ImageScan';
import { ProjectLibrary } from '~/components/library/ProjectLibrary';
import {
    Sidebar,
    DefinitionDialog,
    type Editor,
    ProjectDrawer,
    Labels
} from '~/components/library/StaffTools';
import { useTableDisplay } from '~/components/TableDisplay';
import {
    reviewLabels,
    reviewFilter,
    libraryId,
    projectFilters,
    selectedLabels,
    toggleLabel
} from '~/lib/projectLibrary';
import type { StaffFilters, StaffRow, LibraryPage } from '~/lib/projectLibrary';
import { useSubHeaderSlot } from '~/lib/subHeaderSlot';
import { $libraryPage, $libraryOptions } from '~/server/projectLibrary.fns';

export const Route = createFileRoute('/admin/projects')({
    validateSearch: (input: Record<string, unknown>): Pick<StaffFilters, 'review' | 'project'> => ({
        review: reviewFilter.safeParse(input.review).data,
        project: libraryId.safeParse(input.project).data
    }),
    component: AdminProjects,
    head: () => ({ meta: [{ title: 'Projects · Admin · Vizzy Studio' }] })
});
function AdminProjects() {
    const { user } = Route.useRouteContext();
    const initial = Route.useSearch();
    if (!user || (user.role !== 'admin' && user.role !== 'operator')) return null;
    // Display preferences are browser-local. Keep the shell rendered while they hydrate.
    return (
        <ClientOnly
            fallback={
                <div className="h-40 rounded-lg border bg-muted/30 p-6 text-sm text-muted-foreground">
                    Loading projects…
                </div>
            }
        >
            <StaffLibrary
                initial={initial}
                key={user.email + user.role + JSON.stringify(initial)}
                email={user.email}
                admin={user.role === 'admin'}
            />
        </ClientOnly>
    );
}
function StaffLibrary({
    email,
    admin,
    initial
}: {
    initial: StaffFilters;
    email: string;
    admin: boolean;
}) {
    const display = useTableDisplay('project-layout:' + email);
    const [sort, saveSort] = useLocalStorageValue<string>(
        'project-sort:' + email,
        'updatedAt:desc'
    );
    const [filters, setFilters] = useState<StaffFilters>(() => ({
        ...initial,
        sort: projectFilters.shape.sort.safeParse(sort.split(':')[0]).data,
        ascending: sort.endsWith(':asc')
    }));
    const [dropTarget, setDropTarget] = useState<{ collection: string; key: string }>();

    const [query] = useDebouncedValue(filters, { wait: 220 });
    const [stack, paginate] = useState<NonNullable<LibraryPage['cursor']>[]>([]);
    const [selected, setSelected] = useState(new Set<string>());
    const [all, setAll] = useState(false);
    function select(ids: Set<string>) {
        setDropTarget(undefined);
        setAll(false);
        setSelected(ids);
    }
    const [drawer, open] = useState<StaffRow>();
    const [editor, edit] = useState<Editor>();
    const [mobile, toggle] = useState(false);

    const options = useQuery({
        queryKey: ['staffLibrary', email, 'options'],
        queryFn: () => $libraryOptions()
    });
    const cursor = stack.at(-1);
    const page = useQuery({
        queryKey: ['staffLibrary', email, admin, 'page', query, cursor],
        queryFn: () => $libraryPage({ data: { filters: query, cursor, limit: 25 } }),
        placeholderData: keepPreviousData,
        gcTime: 60000,
        enabled: query === filters
    });
    const next = page.data?.next;
    function set(f: StaffFilters) {
        select(new Set());
        paginate([]);
        const next = {
            ...f,
            sort: f.sort ?? filters.sort,
            ascending: f.ascending ?? filters.ascending
        };
        if (next.sort !== filters.sort || next.ascending !== filters.ascending)
            saveSort((next.sort ?? 'updatedAt') + (next.ascending ? ':asc' : ':desc'));
        setFilters(next);
    }
    function move(s: typeof stack) {
        paginate(s);
        document.getElementById('staff-projects')?.scrollIntoView({ block: 'start' });
    }
    const common = { items: options.data?.items ?? [], filters, set, email };
    const total = page.data?.total ?? 0;
    const error = page.error ?? options.error;
    const loading = page.isPending || page.isPlaceholderData || filters !== query;
    const labels = selectedLabels(filters);
    useSubHeaderSlot(
        <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground" aria-live="polite">
                {loading ? '…' : total + (total === 1 ? ' project' : ' projects')}
            </span>
            <Button variant="outline" size="sm" onClick={() => edit('label')}>
                Manage labels
            </Button>
            <Button variant="outline" size="sm" onClick={() => edit('view')}>
                <BookmarkIcon />
                Save view
            </Button>
            <Button size="sm" onClick={() => edit('collection')}>
                <PlusIcon />
                New collection
            </Button>
        </div>
    );
    return (
        <div id="staff-projects" className="flex min-w-0 flex-col gap-5 lg:flex-row lg:gap-6">
            <Button
                variant="outline"
                className="self-start lg:hidden"
                aria-expanded={mobile}
                onClick={() => toggle(!mobile)}
            >
                <SidebarIcon /> Library navigation
            </Button>
            <div className={mobile ? '' : 'hidden lg:block'}>
                <Sidebar
                    {...common}
                    edit={edit}
                    drop={(id, collection) => {
                        if (loading || !page.data?.items.some((p) => p.id === id)) return;
                        if (!all && !selected.has(id)) select(new Set([id]));
                        setDropTarget({ collection, key: crypto.randomUUID() });
                    }}
                />
            </div>
            <section className="min-w-0 flex-1 space-y-4">
                {(filters.review ||
                    filters.project ||
                    filters.archived ||
                    filters.collection ||
                    labels.length > 0) && (
                    <div className="flex flex-wrap gap-2">
                        {filters.review && (
                            <Button
                                variant="secondary"
                                size="xs"
                                onClick={() => set({ ...filters, review: undefined })}
                            >
                                {reviewLabels[filters.review]} <XIcon />
                            </Button>
                        )}
                        {filters.project && (
                            <Button
                                variant="secondary"
                                size="xs"
                                onClick={() => set({ ...filters, project: undefined })}
                            >
                                One project <XIcon />
                            </Button>
                        )}
                        {labels.length > 1 && (
                            <button
                                className="self-center text-xs underline"
                                onClick={() => set({ ...filters, anyLabel: !filters.anyLabel })}
                            >
                                {filters.anyLabel ? 'Any label' : 'All labels'}
                            </button>
                        )}
                        {labels.map((id) => (
                            <Button
                                key={id}
                                size="xs"
                                variant="secondary"
                                onClick={() => set(toggleLabel(filters, id))}
                            >
                                {common.items.find((i) => i.id === id)?.name ?? 'Unavailable label'}
                                <XIcon />
                            </Button>
                        ))}
                        {(['archived', 'collection'] as const).map(
                            (k) =>
                                filters[k] && (
                                    <Button
                                        key={k}
                                        size="xs"
                                        variant="secondary"
                                        onClick={() => set({ ...filters, [k]: undefined })}
                                    >
                                        {k === 'archived'
                                            ? 'Archived'
                                            : filters[k] === 'none'
                                              ? 'Uncategorised'
                                              : (common.items.find((i) => i.id === filters[k])
                                                    ?.name ?? 'Unavailable ' + k)}
                                        <XIcon />
                                    </Button>
                                )
                        )}
                    </div>
                )}
                {error && (
                    <p role="alert">
                        {error.message}{' '}
                        <button
                            className="underline"
                            onClick={() => {
                                void page.refetch();
                                void options.refetch();
                            }}
                        >
                            Retry
                        </button>
                    </p>
                )}
                <ProjectLibrary
                    display={display}
                    controls={
                        <>
                            <select
                                className="h-8 rounded-lg border bg-background px-2 text-xs"
                                aria-label="Search scope"
                                value={filters.scope ?? ''}
                                onChange={(e) =>
                                    set({
                                        ...filters,
                                        scope: (e.target.value ||
                                            undefined) as StaffFilters['scope']
                                    })
                                }
                            >
                                <option value="">Search everything</option>
                                <option value="metadata">Project metadata</option>
                                <option value="draft">Draft slides</option>
                                <option value="published">Published slides</option>
                                <option value="images">Image text (OCR)</option>
                                <option value="notes">Internal notes</option>
                            </select>
                            {filters.scope === 'images' && (
                                <ImageScan
                                    filters={filters}
                                    selected={selected}
                                    all={all}
                                    search={() => {
                                        set({ ...filters, scope: 'images' });
                                        document
                                            .querySelector<HTMLInputElement>(
                                                '#staff-projects input[type=search]'
                                            )
                                            ?.focus();
                                    }}
                                />
                            )}
                            <ExportProjects
                                filters={filters}
                                selected={selected}
                                all={all}
                                disabled={loading || !total}
                            />
                        </>
                    }
                    drag={(e, row) => {
                        e.dataTransfer.setData('application/x-vizzy-project', row.id);
                        e.dataTransfer.effectAllowed = 'copy';
                    }}
                    detail={(row) =>
                        row.hits?.[0] && (
                            <button
                                className="mt-2 block w-full border-l-2 pl-2 text-left text-xs hover:border-foreground"
                                disabled={loading}
                                onClick={() => open(row)}
                            >
                                <span className="font-medium">
                                    {row.hits[0].imageText ? 'OCR · ' : ''}
                                    {row.hits[0].stage} · {row.hits[0].version} ·{' '}
                                    {row.hits[0].title}
                                </span>
                                <span className="mt-1 line-clamp-2 text-muted-foreground">
                                    <Highlight text={row.hits[0].snippet} term={query.q ?? ''} />
                                </span>
                            </button>
                        )
                    }
                    filters={filters}
                    onFilter={(patch) => set({ ...filters, ...patch })}
                    onReset={() => set({})}
                    tags={options.data?.tags ?? []}
                    owners={options.data?.owners ?? []}
                    organisations={options.data?.organisations ?? []}
                    rows={page.data?.items ?? []}
                    onOpen={open}
                    selection={{ ids: selected, change: select, all }}
                    extra={{
                        heading: 'Internal labels',
                        render: (row) => <Labels row={row} items={common.items} />
                    }}
                    toolbar={
                        selected.size > 0 && (
                            <BulkActions
                                key={dropTarget?.key}
                                initialCollection={dropTarget?.collection}
                                all={all}
                                setAll={setAll}
                                ids={selected}
                                change={select}
                                items={common.items}
                                total={total}
                                filters={filters}
                                finish={() => {
                                    select(new Set());
                                    paginate([]);
                                }}
                            />
                        )
                    }
                    loading={loading}
                    previous={stack.length ? () => move(stack.slice(0, -1)) : undefined}
                    next={next ? () => move([...stack, next]) : undefined}
                    page={stack.length + 1}
                />
            </section>
            {editor && (
                <DefinitionDialog {...common} editor={editor} close={() => edit(undefined)} />
            )}
            {drawer && (
                <ProjectDrawer
                    row={page.data?.items.find((i) => i.id === drawer.id) ?? drawer}
                    email={email}
                    admin={admin}
                    items={common.items}
                    close={() => open(undefined)}
                />
            )}
        </div>
    );
}

function Highlight({ text, term }: { text: string; term: string }) {
    const word = term.trim();
    const i = text.toLowerCase().indexOf(word.toLowerCase());
    if (!word || i < 0) return text;
    return (
        <>
            {text.slice(0, i)}
            <mark className="rounded-sm bg-amber-200/60 text-foreground dark:bg-amber-600/40">
                {text.slice(i, i + word.length)}
            </mark>
            {text.slice(i + word.length)}
        </>
    );
}
