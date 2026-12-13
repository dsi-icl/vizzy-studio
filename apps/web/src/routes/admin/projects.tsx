import { BookmarkIcon, PlusIcon, SidebarIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { BulkActions } from '~/components/library/BulkActions';
import { ProjectLibrary } from '~/components/library/ProjectLibrary';
import {
    Sidebar,
    DefinitionDialog,
    type Editor,
    ProjectDrawer,
    Labels
} from '~/components/library/StaffTools';
import { selectedLabels, toggleLabel } from '~/lib/projectLibrary';
import type { StaffFilters, StaffRow, LibraryPage } from '~/lib/projectLibrary';
import { useSubHeaderSlot } from '~/lib/subHeaderSlot';
import { $libraryPage, $libraryOptions } from '~/server/projectLibrary.fns';

export const Route = createFileRoute('/admin/projects')({
    component: AdminProjects,
    head: () => ({ meta: [{ title: 'Projects · Admin · Vizzy Studio' }] })
});
function AdminProjects() {
    const { user } = Route.useRouteContext();
    if (!user || (user.role !== 'admin' && user.role !== 'operator')) return null;
    return <StaffLibrary key={user.email} email={user.email} admin={user.role === 'admin'} />;
}
function StaffLibrary({ email, admin }: { email: string; admin: boolean }) {
    const [filters, setFilters] = useState<StaffFilters>({});
    const [query] = useDebouncedValue(filters, { wait: 220 });
    const [stack, paginate] = useState<NonNullable<LibraryPage['cursor']>[]>([]);
    const [selected, setSelected] = useState(new Set<string>());
    const [all, setAll] = useState(false);
    function select(ids: Set<string>) {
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
        queryKey: ['staffLibrary', email, 'page', query, cursor],
        queryFn: () => $libraryPage({ data: { filters: query, cursor, limit: 25 } }),
        placeholderData: keepPreviousData,
        enabled: query === filters
    });
    const next = page.data?.next;
    function set(f: StaffFilters) {
        select(new Set());
        paginate([]);
        setFilters(f);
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
                <Sidebar {...common} edit={edit} />
            </div>
            <section className="min-w-0 flex-1 space-y-4">
                {(filters.archived || filters.collection || labels.length > 0) && (
                    <div className="flex flex-wrap gap-2">
                        {labels.length > 1 && (
                            <span className="self-center text-xs text-muted-foreground">
                                All labels
                            </span>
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
                    filters={filters}
                    onFilter={(patch) => set({ ...filters, ...patch })}
                    onReset={() => set({})}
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
