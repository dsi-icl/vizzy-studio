import { MagnifyingGlassIcon, SlidersHorizontalIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { DateDisplay } from '@repo/ui/components/date-display';
import { Input } from '@repo/ui/components/input';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { ResourceTable } from '~/components/ResourceTable';
import { DisplayControls, type TableDisplay } from '~/components/TableDisplay';
import type { ProjectFilters, ProjectRow } from '~/lib/projectLibrary';
import { selectedFacets } from '~/lib/projectLibrary';
import type { ResourceColumn } from '~/lib/tableFeatures';

import { EmptyList } from './AdminFeedback';
import { MultiFilter } from './MultiFilter';

export const field = 'rounded-lg border bg-background px-2 py-2 text-sm min-w-0 max-w-full';
type Props<T extends ProjectRow> = {
    filters: ProjectFilters;
    onFilter: (patch: ProjectFilters) => void;
    onReset: () => void;
    organisations: string[];
    tags?: string[];
    owners?: string[];
    rows: T[];
    onOpen: (row: T) => void;
    display?: TableDisplay;
    controls?: ReactNode;
    detail?: (r: T) => ReactNode;
    drag?: (e: React.DragEvent, item: T) => void;
    toolbar?: ReactNode;
    extra?: { heading: string; render: (row: T) => ReactNode };
    selection?: { all?: boolean; ids: Set<string>; change: (ids: Set<string>) => void };
    loading: boolean;
    previous?: () => void;
    next?: () => void;
    page: number;
};
export function Publication({ row }: { row: ProjectRow }) {
    return (
        <span
            title={
                row.publication === 'changes'
                    ? 'The draft and published version have different revision IDs. Their content may be identical.'
                    : undefined
            }
            className={
                row.publication === 'draft'
                    ? 'text-muted-foreground'
                    : row.publication === 'changes'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-green-700 dark:text-green-300'
            }
        >
            ●{' '}
            {row.publication === 'draft'
                ? 'Draft'
                : row.publication === 'changes'
                  ? 'Published · separate draft'
                  : 'Published'}
        </span>
    );
}

// Data, extra columns and actions are supplied by the host. No staff endpoints here.
export function ProjectLibrary<T extends ProjectRow>({
    filters: f,
    onFilter,
    organisations,
    tags = [],
    owners = [],
    rows,
    onOpen,
    controls,
    display,
    detail,
    drag,
    toolbar,
    extra,
    selection,
    loading,
    previous,
    next,
    page,
    onReset
}: Props<T>) {
    const [advanced, setAdvanced] = useState(false);
    const [anchor, setAnchor] = useState<string>();
    const all = rows.length > 0 && rows.every((r) => selection?.all || selection?.ids.has(r.id));
    function toggle(targets: T[], checked: boolean) {
        if (!selection) return;
        const ids = new Set(selection.ids);
        for (const r of targets)
            if (checked) ids.add(r.id);
            else ids.delete(r.id);
        selection.change(ids);
    }
    const root = useRef<HTMLDivElement>(null);
    const search = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (!display) return;
        function key(e: KeyboardEvent) {
            if (document.querySelector('[role=dialog]') || e.defaultPrevented || e.altKey) return;
            const mod = e.metaKey || e.ctrlKey;
            if (!mod && !loading && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
                const buttons = Array.from(
                    root.current?.querySelectorAll<HTMLButtonElement>(
                        '[data-open-project]:not(:disabled)'
                    ) ?? []
                );
                const index = buttons.indexOf(e.target as HTMLButtonElement);
                if (buttons.length && (index >= 0 || e.target === search.current)) {
                    e.preventDefault();
                    const step = e.key === 'ArrowDown' ? 1 : -1;
                    if (index === 0 && step === -1) search.current?.focus();
                    else
                        buttons[
                            index < 0
                                ? step === 1
                                    ? 0
                                    : buttons.length - 1
                                : Math.min(index + step, buttons.length - 1)
                        ]?.focus();
                    return;
                }
            }
            if (mod && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                search.current?.select();
                return;
            }
            if (
                (e.target as HTMLElement)?.closest(
                    'input,select,textarea,button,[contenteditable=true]'
                ) ||
                loading
            )
                return;
            if (e.key === '/' && !mod) {
                e.preventDefault();
                search.current?.focus();
            }
            if (mod && e.key.toLowerCase() === 'a' && !selection?.all) {
                e.preventDefault();
                toggle(rows, !all);
            }
            if (e.key === 'Escape') selection?.change(new Set());
            if (!mod && e.key === 'ArrowRight') next?.();
            if (!mod && e.key === 'ArrowLeft') previous?.();
        }
        document.addEventListener('keydown', key);
        return () => document.removeEventListener('keydown', key);
    });
    const sort = (label: string, key: ProjectFilters['sort']) => {
        const active = (f.sort ?? 'updatedAt') === key;
        return (
            <button
                className="hover:underline"
                onClick={() =>
                    onFilter({
                        sort: key,
                        ascending: active
                            ? !f.ascending
                            : key === 'name' || key === 'authorOrganisation'
                    })
                }
            >
                {label}
                {active ? (f.ascending ? ' ↑' : ' ↓') : ''}
            </button>
        );
    };
    const columns: ResourceColumn<T>[] = [];
    if (selection)
        columns.push({
            id: 'select',
            size: 44,
            enableResizing: false,
            header: () => (
                <input
                    type="checkbox"
                    aria-label="Select this page"
                    checked={all}
                    disabled={selection.all || loading || !rows.length}
                    onChange={(e) => toggle(rows, e.target.checked)}
                />
            ),
            cell: ({ row: { original: r, index } }) => (
                <input
                    type="checkbox"
                    aria-label={'Select ' + r.name}
                    disabled={selection.all || loading}
                    checked={selection.all || selection.ids.has(r.id)}
                    onChange={(e) => {
                        const from = rows.findIndex((x) => x.id === anchor);
                        toggle(
                            (e.nativeEvent as MouseEvent).shiftKey && from >= 0
                                ? rows.slice(Math.min(index, from), Math.max(index, from) + 1)
                                : [r],
                            e.target.checked
                        );
                        setAnchor(r.id);
                    }}
                />
            )
        });
    columns.push(
        {
            id: 'name',
            size: 246,
            minSize: 145,
            header: () => sort('Project', 'name'),
            cell: ({ row: { original: r } }) => (
                <div className="max-w-full wrap-anywhere">
                    <button
                        data-open-project=""
                        aria-haspopup="dialog"
                        className="block rounded-sm text-left font-semibold hover:underline focus-visible:ring-2"
                        disabled={loading}
                        onClick={() => onOpen(r)}
                    >
                        {r.name}
                    </button>
                    <span className="text-xs text-muted-foreground">{r.authorOrganisation}</span>
                    {detail?.(r)}
                </div>
            )
        },
        {
            id: 'owners',
            size: 198,
            minSize: 96,
            header: 'Owners',
            cell: ({ row }) => (
                <div className="max-w-48 wrap-anywhere text-muted-foreground">
                    {row.original.owners.join(', ') || 'Unassigned'}
                </div>
            )
        },
        {
            id: 'publication',
            size: 189,
            minSize: 119,
            header: 'Publication',
            cell: ({ row }) => <Publication row={row.original} />
        }
    );
    if (extra)
        columns.push({
            id: 'extra',
            header: extra.heading,
            cell: ({ row }) => extra.render(row.original)
        });
    columns.push({
        id: 'updatedAt',
        size: 145,
        minSize: 114,
        header: () => sort('Updated', 'updatedAt'),
        cell: ({ row }) => (
            <DateDisplay className="text-muted-foreground" value={row.original.updatedAt} />
        )
    });
    const selected = selectedFacets(f);
    const groups = [
        { key: 'tags', label: 'Tags', choices: tags, single: 'tag' },
        {
            key: 'organisations',
            label: 'Organisations',
            choices: organisations,
            single: 'organisation'
        },
        { key: 'owners', label: 'Owners', choices: owners, single: 'owner' }
    ] as const;
    function change(group: (typeof groups)[number], values: string[]) {
        onFilter({
            [group.key]: values,
            [group.single]: undefined,
            ...(group.key === 'tags' && values.length < 2 ? { everyTag: undefined } : {})
        });
    }
    const chips = (['visibility', 'since', 'until'] as const).filter((k) => f[k]);
    return (
        <div ref={root} className="space-y-3 text-sm [&_input[type=checkbox]]:accent-foreground">
            {display && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">{controls}</div>
                    <DisplayControls
                        display={display}
                        columns={{
                            ...(selection ? { select: 'Selection' } : {}),
                            name: 'Project',
                            owners: 'Owners',
                            publication: 'Publication',
                            ...(extra ? { extra: extra.heading } : {}),
                            updatedAt: 'Updated'
                        }}
                    />
                </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-52 flex-1">
                    <MagnifyingGlassIcon className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
                    <Input
                        className="h-9 rounded-lg pl-9"
                        ref={search}
                        aria-label="Search projects"
                        aria-keyshortcuts="Control+k Meta+k /"
                        type="search"
                        placeholder={
                            controls
                                ? 'Search projects, slides and notes…  ⌘/Ctrl K'
                                : 'Search projects, descriptions, people and tags'
                        }
                        value={f.q ?? ''}
                        maxLength={200}
                        onChange={(e) => onFilter({ q: e.target.value })}
                    />
                </div>
                {groups.map((group) => (
                    <MultiFilter
                        key={group.key}
                        label={group.label}
                        choices={group.choices}
                        selection={selected[group.key]}
                        onChange={(values) => change(group, values)}
                    >
                        {group.key === 'tags' && selected.tags.length > 1 && (
                            <label className="flex items-center gap-2 border-t pt-2 text-xs">
                                <input
                                    type="checkbox"
                                    className="accent-foreground"
                                    checked={!!f.everyTag}
                                    onChange={(e) => onFilter({ everyTag: e.target.checked })}
                                />
                                Require every selected tag
                            </label>
                        )}
                    </MultiFilter>
                ))}
                <select
                    className={field + ' w-44'}
                    aria-label="Publication"
                    value={f.publication ?? ''}
                    onChange={(e) =>
                        onFilter({
                            publication: (e.target.value ||
                                undefined) as ProjectFilters['publication']
                        })
                    }
                >
                    <option value="">Publication</option>
                    <option value="draft">Draft</option>
                    <option value="published">Published</option>
                    <option value="changes">Separate draft</option>
                </select>
                <Button
                    variant="outline"
                    aria-expanded={advanced}
                    onClick={() => setAdvanced(!advanced)}
                >
                    <SlidersHorizontalIcon /> Filters {chips.length ? ' · ' + chips.length : ''}
                </Button>
            </div>
            {advanced && (
                <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 xl:grid-cols-3">
                    {(['since', 'until'] as const).map((k, j) => (
                        <label key={k} className="grid gap-1 text-xs">
                            {['Updated from (UTC)', 'Updated through (UTC)'][j]}
                            <input
                                className={field}
                                maxLength={200}
                                type="date"
                                value={f[k] ?? ''}
                                onChange={(e) => onFilter({ [k]: e.target.value || undefined })}
                            />
                        </label>
                    ))}
                    <label className="grid gap-1 text-xs">
                        Visibility
                        <select
                            className={field}
                            value={f.visibility ?? ''}
                            onChange={(e) =>
                                onFilter({
                                    visibility: (e.target.value ||
                                        undefined) as ProjectFilters['visibility']
                                })
                            }
                        >
                            <option value="">Any</option>
                            <option value="private">Private</option>
                            <option value="public">Public</option>
                        </select>
                    </label>
                    <label className="grid gap-1 text-xs">
                        Sort by
                        <select
                            className={field}
                            value={f.sort ?? 'updatedAt'}
                            onChange={(e) =>
                                onFilter({ sort: e.target.value as ProjectFilters['sort'] })
                            }
                        >
                            <option value="updatedAt">Updated</option>
                            <option value="createdAt">Created</option>
                            <option value="name">Project</option>
                            <option value="authorOrganisation">Organisation</option>
                        </select>
                    </label>
                    <button
                        className="text-left underline"
                        onClick={() => onFilter({ ascending: !f.ascending })}
                    >
                        {f.ascending ? 'Ascending ↑' : 'Descending ↓'}
                    </button>
                </div>
            )}
            {(!!f.rules?.length ||
                chips.length > 0 ||
                f.q ||
                groups.some((g) => selected[g.key].length) ||
                f.publication) && (
                <div className="flex flex-wrap gap-2">
                    {groups.map((group) =>
                        selected[group.key].map((item) => (
                            <Button
                                key={group.key + item}
                                variant="secondary"
                                size="xs"
                                onClick={() =>
                                    change(
                                        group,
                                        selected[group.key].filter((i) => i !== item)
                                    )
                                }
                            >
                                <span className="max-w-64 truncate">
                                    {group.key === 'tags'
                                        ? f.everyTag
                                            ? 'All tags'
                                            : 'Tag'
                                        : group.label}{' '}
                                    · {item}
                                </span>
                                <XIcon />
                            </Button>
                        ))
                    )}
                    {!!f.rules?.length && (
                        <Button
                            size="xs"
                            variant="secondary"
                            title={f.rules
                                .map(
                                    (r) =>
                                        r.field +
                                        (r.exclude ? ' excludes ' : ' contains ') +
                                        r.value
                                )
                                .join(f.anyRule ? ' or ' : ' and ')}
                            onClick={() => onFilter({ rules: undefined, anyRule: undefined })}
                        >
                            Saved conditions · {f.rules.length}
                            <XIcon />
                        </Button>
                    )}
                    {chips.map((k) => (
                        <Button
                            size="xs"
                            variant="secondary"
                            key={k}
                            onClick={() => onFilter({ [k]: undefined })}
                        >
                            {k} · {f[k]}
                            <XIcon />
                        </Button>
                    ))}
                    <Button variant="ghost" size="xs" onClick={onReset}>
                        Reset filters
                    </Button>
                </div>
            )}
            {toolbar}
            <ResourceTable
                display={display}
                drag={drag}
                data={rows}
                columns={columns}
                getId={(r) => r.id}
                loading={loading}
                selected={(r) => !!selection && (!!selection.all || selection.ids.has(r.id))}
                empty={
                    <EmptyList title="No projects found" reset={onReset}>
                        Try another search or clear filters to return to active projects.
                    </EmptyList>
                }
            />
            <div className="flex items-center justify-end gap-3">
                {display && (
                    <span className="mr-auto hidden text-xs text-muted-foreground xl:block">
                        / Search · ↑ ↓ Projects · Enter Open · Ctrl/⌘ A Select page · ← → Pages ·
                        Esc Clear
                    </span>
                )}
                <Button
                    size="sm"
                    variant="outline"
                    disabled={!previous || loading}
                    onClick={previous}
                >
                    Previous
                </Button>{' '}
                <span aria-live="polite">Page {page}</span>
                <Button size="sm" variant="outline" disabled={!next || loading} onClick={next}>
                    Next
                </Button>
            </div>
        </div>
    );
}
