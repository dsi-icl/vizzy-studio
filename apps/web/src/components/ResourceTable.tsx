import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Input } from '@repo/ui/components/input';
import { useDebouncedValue } from '@tanstack/react-pacer';
import {
    functionalUpdate,
    flexRender,
    getCoreRowModel,
    getFilteredRowModel,
    useReactTable,
    type ColumnDef
} from '@tanstack/react-table';
import { type ReactNode } from 'react';

import { SkeletonRows } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
import { useSubHeaderSlot } from '~/lib/subHeaderSlot';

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
    return (
        <div className="relative min-w-40 flex-1">
            <MagnifyingGlassIcon className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input
                type="search"
                className="h-9 rounded-lg pl-9"
                placeholder={placeholder}
                aria-label={placeholder}
                maxLength={200}
                value={value}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
}

export function useAdminRows<T>(
    data: T[],
    placeholder: string,
    searchText: (item: T) => string,
    facets: { title: string; options: string[]; key: (item: T) => string }[] = []
) {
    const [input, change] = useAdminState(placeholder, '');
    const [search] = useDebouncedValue(input, { wait: 180 });
    const [values, set] = useAdminState<Record<string, string>>(placeholder + ':facets', {});
    const columns: ColumnDef<T>[] = [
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
    // Table v8 exposes a mutable instance. Read the row model on every render.
    // oxlint-disable-next-line react-hooks-js/incompatible-library
    const table = useReactTable({
        data,
        columns,
        state: { columnFilters },
        getCoreRowModel: getCoreRowModel(),
        getFilteredRowModel: getFilteredRowModel(),
        autoResetPageIndex: false
    });
    useSubHeaderSlot(
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:min-w-64">
            <SearchBox placeholder={placeholder} value={input} onChange={change} />
            {facets.map((f) => (
                <select
                    key={f.title}
                    aria-label={f.title}
                    className="h-9 rounded-lg border bg-background px-2 text-sm"
                    value={values[f.title] ?? ''}
                    onChange={(e) => set({ ...values, [f.title]: e.target.value })}
                >
                    <option value="">All {f.title}</option>
                    {f.options.map((key) => (
                        <option key={key} value={key}>
                            {key}
                        </option>
                    ))}
                </select>
            ))}
            {(input || Object.values(values).some(Boolean)) && (
                <button
                    className="text-xs underline"
                    onClick={() => {
                        change('');
                        set({});
                    }}
                >
                    Clear filters
                </button>
            )}
        </div>
    );
    return table.getRowModel().rows.map((row) => row.original);
}

export function ResourceTable<T>({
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
    columns: ColumnDef<T>[];
    getId: (item: T) => string;
    selected?: (item: T) => boolean;
    empty: ReactNode;
    display?: TableDisplay;
    drag?: (e: React.DragEvent, item: T) => void;
    loading?: boolean;
}) {
    // Table v8 exposes a mutable instance. Read the row model on every render.
    // oxlint-disable-next-line react-hooks-js/incompatible-library
    const table = useReactTable({
        data,
        columns,
        getRowId: getId,
        getCoreRowModel: getCoreRowModel(),
        state: display?.state,
        onColumnSizingChange: (next) => {
            if (display)
                display.update({
                    columnSizing: functionalUpdate(next, display.state.columnSizing)
                });
        },
        manualFiltering: true,
        manualSorting: true,
        manualPagination: true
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
                            'relative space-y-2 rounded-xl border p-4 text-[13px] transition hover:border-foreground/40 ' +
                            (selected?.(row.original) ? 'border-foreground/40 bg-muted/50' : '')
                        }
                    >
                        {row.getAllCells().map((cell) => (
                            <div
                                key={cell.id}
                                className={
                                    cell.column.id === 'select'
                                        ? 'absolute top-4 right-4'
                                        : cell.column.id === 'name'
                                          ? 'pr-6 text-base'
                                          : 'text-xs'
                                }
                            >
                                {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </div>
                        ))}
                    </article>
                ))}
            </div>
        );
    return (
        <div className="max-w-full overflow-x-auto rounded-lg border" aria-busy={loading}>
            <table
                style={
                    display
                        ? { tableLayout: 'fixed', width: table.getTotalSize(), minWidth: '100%' }
                        : undefined
                }
                className={
                    (display?.state.layout === 'compact' ? '[&_td]:py-1! ' : '') +
                    'w-full text-left text-[13px] [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-3 [&_th]:font-medium'
                }
            >
                <thead className="bg-muted/70 text-muted-foreground">
                    {table.getHeaderGroups().map((group) => (
                        <tr key={group.id}>
                            {group.headers.map((header) => (
                                <th
                                    className="relative"
                                    style={display ? { width: header.getSize() } : undefined}
                                    key={header.id}
                                >
                                    {flexRender(
                                        header.column.columnDef.header,
                                        header.getContext()
                                    )}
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
                                            className="absolute inset-y-2 right-0 w-1.5 cursor-col-resize touch-none border-r hover:border-foreground"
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
                                'border-t hover:bg-muted/50 ' +
                                (selected?.(row.original) ? 'bg-blue-500/5' : '')
                            }
                        >
                            {row.getVisibleCells().map((cell) => (
                                <td className={display ? 'wrap-anywhere' : undefined} key={cell.id}>
                                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
            {!data.length && <div className="p-8 text-center text-muted-foreground">{empty}</div>}
        </div>
    );
}
