import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useHydrated } from '@tanstack/react-router';
import { type RowData, functionalUpdate, flexRender, useTable } from '@tanstack/react-table';
import { type ReactNode } from 'react';

import { SkeletonRows } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
import { features, type ResourceColumn } from '~/lib/tableFeatures';

import type { TableDisplay } from './TableDisplay';

export function SearchBox({
    placeholder,
    value,
    onChange
}: {
    placeholder: string;
    value: string;
    onChange: (s: string) => void;
}) {
    // Text typed into the server-rendered field would be lost at hydration; it opens once live.
    const hydrated = useHydrated();
    return (
        <div className="relative max-w-90 min-w-64 flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-text-2" />
            <Input
                type="search"
                className="pl-8"
                placeholder={placeholder}
                aria-label={placeholder}
                maxLength={200}
                value={value}
                disabled={!hydrated}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}

export function useAdminRows<T extends RowData>(
    data: T[],
    placeholder: string,
    searchText: (item: T) => string,
    facets: { title: string; options: string[]; key: (item: T) => string; all?: string }[] = []
) {
    const [input, change] = useAdminState(placeholder, '');
    const [search] = useDebouncedValue(input, { wait: 180 });
    const [values, set] = useAdminState<Record<string, string>>(placeholder + ':facets', {});
    const columns: ResourceColumn<T>[] = [
        { id: 'search', accessorFn: searchText, filterFn: 'includesString' },
        ...facets.map(({ title, key }) => ({
            id: title,
            accessorFn: key,
            filterFn: 'equalsString' as const
        }))
    ];
    const columnFilters = [
        { id: 'search', value: search.trim() },
        ...facets.map((f) => ({ id: f.title, value: values[f.title] ?? '' }))
    ].filter((f) => f.value);
    const table = useTable({
        features,
        data,
        columns,
        state: { columnFilters }
    });
    const filtered = !!input || Object.values(values).some(Boolean);
    const toolbar = (
        <div className="flex flex-wrap items-center gap-3">
            <SearchBox placeholder={placeholder} value={input} onChange={change} />
            {facets.map((f) => (
                <FilterSelect
                    key={f.title}
                    label={f.title}
                    value={values[f.title] ?? ''}
                    all={f.all ?? 'All ' + f.title}
                    options={f.options}
                    onChange={(value) => set({ ...values, [f.title]: value })}
                />
            ))}
            {filtered && (
                <Button
                    variant="ghost"
                    onClick={() => {
                        change('');
                        set({});
                    }}
                >
                    Clear filters
                </Button>
            )}
        </div>
    );
    const reset = filtered
        ? () => {
              change('');
              set({});
          }
        : undefined;
    return { rows: table.getRowModel().rows.map((row) => row.original), toolbar, reset, set };
}

/** A native select styled as a kit control: one filter with an "All …" choice. */
export function FilterSelect({
    label,
    value,
    all,
    options,
    onChange
}: {
    label: string;
    value: string;
    all: string;
    options: readonly (string | readonly [string, string])[];
    onChange: (value: string) => void;
}) {
    // A choice made on the server-rendered select would be lost at hydration; it opens once live.
    const hydrated = useHydrated();
    return (
        <select
            disabled={!hydrated}
            aria-label={label}
            className="h-control rounded-ctl border border-line-2 bg-field px-2.5 text-ui text-text outline-accent focus-visible:outline-2"
            value={value}
            onChange={(e) => onChange(e.target.value)}
        >
            <option value="">{all}</option>
            {options.map((option) => {
                const [key, text] = typeof option === 'string' ? [option, option] : option;
                return (
                    <option key={key} value={key}>
                        {text}
                    </option>
                );
            })}
        </select>
    );
}

/**
 * Renders a column's header or cell inside one stable component. Hosts rebuild their column
 * definitions on every render, and `flexRender` would mount each new function as a new component
 * type, replacing the cell's DOM (and losing keyboard focus) whenever the host re-renders.
 */
function Rendered<P extends object>({ render, props }: { render: unknown; props: P }): ReactNode {
    return typeof render === 'function'
        ? (render as (props: P) => ReactNode)(props)
        : flexRender(render as ReactNode, props);
}

export function ResourceTable<T extends RowData>({
    data,
    columns,
    getId,
    selected,
    empty,
    display,
    drag,
    loading = false
}: {
    data: T[];
    columns: ResourceColumn<T>[];
    getId: (item: T) => string;
    selected?: (item: T) => boolean;
    empty: ReactNode;
    display?: TableDisplay;
    drag?: (e: React.DragEvent, item: T) => void;
    loading?: boolean;
}) {
    const table = useTable({
        features,
        data,
        columns,
        getRowId: getId,
        state: display?.state,
        onColumnSizingChange: (next) => {
            if (display)
                display.update({
                    columnSizing: functionalUpdate(next, display.state.columnSizing)
                });
        },
        manualFiltering: true,
        manualSorting: true
    });
    const draggable = (item: T) => ({
        draggable: !!drag && !loading,
        onDragStart: (e: React.DragEvent) => drag?.(e, item)
    });
    if (loading && !data.length) return <SkeletonRows />;
    if (display?.state.layout === 'grid' && data.length)
        return (
            <div aria-busy={loading} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {table.getRowModel().rows.map((row) => (
                    <article
                        key={row.id}
                        {...draggable(row.original)}
                        className={
                            'relative space-y-2 rounded-box border border-line bg-panel p-4 transition-colors hover:border-line-3 ' +
                            (selected?.(row.original) ? 'border-accent bg-accent-bg' : '')
                        }
                    >
                        {row.getAllCells().map((cell) => (
                            <div
                                key={cell.id}
                                className={
                                    cell.column.id === 'select'
                                        ? 'absolute top-4 right-4'
                                        : cell.column.id === 'name'
                                          ? 'pr-6 text-body'
                                          : 'text-text-2'
                                }
                            >
                                <Rendered
                                    render={cell.column.columnDef.cell}
                                    props={cell.getContext()}
                                />
                            </div>
                        ))}
                    </article>
                ))}
            </div>
        );
    return (
        <div
            className="max-w-full overflow-x-auto rounded-box border border-line"
            aria-busy={loading}
        >
            <table
                style={
                    display
                        ? { tableLayout: 'fixed', width: table.getTotalSize(), minWidth: '100%' }
                        : undefined
                }
                className={
                    (display?.state.layout === 'compact' ? '[&_td]:py-1! ' : '') +
                    'w-full text-left text-ui [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-2.5 [&_th]:font-medium'
                }
            >
                <thead className="bg-panel text-text-2">
                    {table.getHeaderGroups().map((group) => (
                        <tr key={group.id}>
                            {group.headers.map((header) => (
                                <th
                                    className="relative"
                                    style={display ? { width: header.getSize() } : undefined}
                                    key={header.id}
                                >
                                    <Rendered
                                        render={header.column.columnDef.header}
                                        props={header.getContext()}
                                    />
                                    {display && header.column.getCanResize() && (
                                        <button
                                            type="button"
                                            aria-label={'Resize ' + header.id}
                                            onKeyDown={(e) => {
                                                if (
                                                    e.key === 'ArrowRight' ||
                                                    e.key === 'ArrowLeft'
                                                ) {
                                                    e.preventDefault();
                                                    display.update({
                                                        columnSizing: {
                                                            ...display.state.columnSizing,
                                                            [header.id]: Math.max(
                                                                header.column.columnDef.minSize ??
                                                                    20,
                                                                header.getSize() +
                                                                    (e.key === 'ArrowRight'
                                                                        ? 10
                                                                        : -10)
                                                            )
                                                        }
                                                    });
                                                }
                                            }}
                                            title="Drag to resize · double click to reset"
                                            className="absolute inset-y-2 right-0 w-1.5 cursor-col-resize touch-none border-r border-line-2 hover:border-text"
                                            onMouseDown={header.getResizeHandler()}
                                            onTouchStart={header.getResizeHandler()}
                                            onDoubleClick={() => header.column.resetSize()}
                                        />
                                    )}
                                </th>
                            ))}
                        </tr>
                    ))}
                </thead>
                <tbody>
                    {table.getRowModel().rows.map((row) => (
                        <tr
                            key={row.id}
                            {...draggable(row.original)}
                            className={
                                'border-t border-line hover:bg-hover ' +
                                (selected?.(row.original) ? 'bg-accent-bg' : '')
                            }
                        >
                            {row.getVisibleCells().map((cell) => (
                                <td className={display ? 'wrap-anywhere' : undefined} key={cell.id}>
                                    <Rendered
                                        render={cell.column.columnDef.cell}
                                        props={cell.getContext()}
                                    />
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
            {!data.length && <div className="p-6 text-center text-text-2">{empty}</div>}
        </div>
    );
}
