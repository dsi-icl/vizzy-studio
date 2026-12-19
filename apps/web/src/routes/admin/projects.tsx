import { SidebarIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { PageHead } from '@repo/ui/components/page-head';
import { Tabs, TabsList, TabsTrigger } from '@repo/ui/components/tabs';
import { useLocalStorageValue } from '@repo/ui/hooks/use-localstorage-value';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { ClientOnly, createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { Notice, SkeletonRows } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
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
import { BulkHistory, ProjectReport, reportQuery } from '~/components/operations/Report';
import { FilterSelect } from '~/components/ResourceTable';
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
import { $libraryPage, $libraryOptions } from '~/server/projectLibrary.fns';

export const Route = createFileRoute('/admin/projects')({
    validateSearch: (input: Record<string, unknown>): Pick<StaffFilters, 'review' | 'project'> => ({
        review: reviewFilter.safeParse(input.review).data,
        project: libraryId.safeParse(input.project).data
    }),
    component: AdminProjects,
    head: () => ({ meta: [{ title: 'Projects · Operations · Vizzy Studio' }] })
});
const tabs = [
    ['library', 'Projects'],
    ['health', 'Health'],
    ['duplicates', 'Duplicates'],
    ['history', 'Bulk history']
] as const;
type Tab = (typeof tabs)[number][0];
const scopes = [
    ['metadata', 'Project metadata'],
    ['draft', 'Draft slides'],
    ['published', 'Published slides'],
    ['images', 'Image text'],
    ['notes', 'Internal notes']
] as const;
function AdminProjects() {
    const { user } = Route.useRouteContext();
    const initial = Route.useSearch();
    if (!user || (user.role !== 'admin' && user.role !== 'operator')) return null;
    // Display preferences are browser-local. Keep the shell rendered while they hydrate.
    return (
        <ClientOnly
            fallback={
                <>
                    <PageHead title="Projects" />
                    <SkeletonRows rows={6} />
                </>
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
    const key = 'projects:' + JSON.stringify(initial);
    const [filters, setFilters] = useAdminState<StaffFilters>(key, () => ({
        ...initial,
        sort: projectFilters.shape.sort.safeParse(sort.split(':')[0]).data,
        ascending: sort.endsWith(':asc')
    }));
    const [dropTarget, setDropTarget] = useState<{ collection: string; key: string }>();

    const [query] = useDebouncedValue(filters, { wait: 220 });
    const [stack, paginate] = useAdminState<NonNullable<LibraryPage['cursor']>[]>(
        key + ':pages',
        []
    );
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
    const [tab, setTab] = useAdminState<Tab>('projects:tab', 'library');
    const account = [email, admin];
    const health = useQuery(
        reportQuery(account, { section: 'health', group: 'project', page: 0, term: '' })
    );
    const counts = health.data?.summary.counts;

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
    const common = {
        items: options.data?.items ?? [],
        filters,
        set: (f: StaffFilters) => {
            setTab('library');
            set(f);
        },
        email
    };
    const total = page.data?.total ?? 0;
    const error = page.error ?? options.error;
    const loading = page.isPending || page.isPlaceholderData || filters !== query;
    const labels = selectedLabels(filters);
    return (
        <>
            <PageHead
                title="Projects"
                actions={
                    <Button variant="outline" onClick={() => edit('label')}>
                        Manage labels
                    </Button>
                }
            />
            <div id="staff-projects" className="flex min-w-0 flex-col gap-5 lg:flex-row lg:gap-8">
                <Button
                    variant="outline"
                    className="self-start lg:hidden"
                    aria-expanded={mobile}
                    onClick={() => toggle(!mobile)}
                >
                    <SidebarIcon /> Library views
                </Button>
                <div className={mobile ? '' : 'hidden lg:block'}>
                    <Sidebar
                        {...common}
                        counts={counts}
                        edit={edit}
                        drop={(id, collection) => {
                            if (loading || !page.data?.items.some((p) => p.id === id)) return;
                            if (!all && !selected.has(id)) select(new Set([id]));
                            setDropTarget({ collection, key: crypto.randomUUID() });
                        }}
                    />
                </div>
                <section className="flex min-w-0 flex-1 flex-col gap-4">
                    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
                        <TabsList className="w-full overflow-x-auto border-b border-line">
                            {tabs.map(([value, name]) => (
                                <TabsTrigger key={value} value={value}>
                                    {name}
                                    {value === 'library' && !loading && (
                                        <span className="font-mono text-text-3">{total}</span>
                                    )}
                                    {value === 'health' && health.data && (
                                        <span className="font-mono text-text-3">
                                            {health.data.total}
                                        </span>
                                    )}
                                    {value === 'duplicates' && counts && (
                                        <span className="font-mono text-text-3">
                                            {counts.duplicates}
                                        </span>
                                    )}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                    </Tabs>
                    {tab === 'health' || tab === 'duplicates' ? (
                        <ProjectReport section={tab} account={account} />
                    ) : tab === 'history' ? (
                        <BulkHistory account={account} />
                    ) : (
                        <>
                            {(filters.review ||
                                filters.project ||
                                filters.archived ||
                                filters.collection ||
                                labels.length > 0) && (
                                <div className="flex flex-wrap gap-2">
                                    {filters.review && (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => set({ ...filters, review: undefined })}
                                        >
                                            {reviewLabels[filters.review]} <XIcon />
                                        </Button>
                                    )}
                                    {filters.project && (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => set({ ...filters, project: undefined })}
                                        >
                                            One project <XIcon />
                                        </Button>
                                    )}
                                    {labels.length > 1 && (
                                        <button
                                            className="self-center text-ui text-text-2 underline hover:text-text"
                                            onClick={() =>
                                                set({ ...filters, anyLabel: !filters.anyLabel })
                                            }
                                        >
                                            {filters.anyLabel ? 'Any label' : 'All labels'}
                                        </button>
                                    )}
                                    {labels.map((id) => (
                                        <Button
                                            key={id}
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => set(toggleLabel(filters, id))}
                                        >
                                            {common.items.find((i) => i.id === id)?.name ??
                                                'Unavailable label'}
                                            <XIcon />
                                        </Button>
                                    ))}
                                    {(['archived', 'collection'] as const).map(
                                        (k) =>
                                            filters[k] && (
                                                <Button
                                                    key={k}
                                                    size="sm"
                                                    variant="secondary"
                                                    onClick={() =>
                                                        set({ ...filters, [k]: undefined })
                                                    }
                                                >
                                                    {k === 'archived'
                                                        ? 'Archived'
                                                        : filters[k] === 'none'
                                                          ? 'Uncategorised'
                                                          : (common.items.find(
                                                                (i) => i.id === filters[k]
                                                            )?.name ?? 'Unavailable ' + k)}
                                                    <XIcon />
                                                </Button>
                                            )
                                    )}
                                    <Button variant="ghost" size="sm" onClick={() => edit('view')}>
                                        Save view
                                    </Button>
                                </div>
                            )}
                            {error && (
                                <Notice
                                    state="error"
                                    retry={() => {
                                        void page.refetch();
                                        void options.refetch();
                                    }}
                                >
                                    Could not load the project library.
                                </Notice>
                            )}
                            <ProjectLibrary
                                display={display}
                                controls={
                                    <>
                                        <FilterSelect
                                            label="Search in"
                                            all="Everything"
                                            value={filters.scope ?? ''}
                                            options={scopes}
                                            onChange={(v) =>
                                                set({
                                                    ...filters,
                                                    scope: (v || undefined) as StaffFilters['scope']
                                                })
                                            }
                                        />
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
                                            className="mt-2 block w-full border-l-2 border-line-2 pl-2 text-left text-ui hover:border-text"
                                            disabled={loading}
                                            onClick={() => open(row)}
                                        >
                                            <span className="font-medium">
                                                {row.hits[0].imageText ? 'Image text · ' : ''}
                                                {row.hits[0].stage} · {row.hits[0].version} ·{' '}
                                                {row.hits[0].title}
                                            </span>
                                            <span className="mt-1 line-clamp-2 text-text-2">
                                                <Highlight
                                                    text={row.hits[0].snippet}
                                                    term={query.q ?? ''}
                                                />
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
                        </>
                    )}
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
        </>
    );
}

function Highlight({ text, term }: { text: string; term: string }) {
    const word = term.trim();
    const i = text.toLowerCase().indexOf(word.toLowerCase());
    if (!word || i < 0) return text;
    return (
        <>
            {text.slice(0, i)}
            <mark className="rounded-[2px] bg-accent-bg text-text">
                {text.slice(i, i + word.length)}
            </mark>
            {text.slice(i + word.length)}
        </>
    );
}
