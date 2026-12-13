import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Input } from '@repo/ui/components/input';
import { useDebouncedValue } from '@tanstack/react-pacer';
import {
    flexRender,
    getCoreRowModel,
    getFilteredRowModel,
    useReactTable,
    type ColumnDef
} from '@tanstack/react-table';
import { useState, type ReactNode } from 'react';

import { useSubHeaderSlot } from '~/lib/subHeaderSlot';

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
    const [input, change] = useState('');
    const [search] = useDebouncedValue(input, { wait: 180 });
    const [values, set] = useState<Record<string, string>>({});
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
    loading = false
}: {
    data: T[];
    columns: ColumnDef<T>[];
    getId: (item: T) => string;
    selected?: (item: T) => boolean;
    empty: ReactNode;
    loading?: boolean;
}) {
    // Table v8 exposes a mutable instance. Read the row model on every render.
    // oxlint-disable-next-line react-hooks-js/incompatible-library
    const table = useReactTable({
        data,
        columns,
        getRowId: getId,
        getCoreRowModel: getCoreRowModel(),
        manualFiltering: true,
        manualSorting: true,
        manualPagination: true
    });
    return (
        <div className="overflow-x-auto rounded-lg border" aria-busy={loading}>
            <table className="w-full text-left text-[13px] [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-3 [&_th]:font-medium">
                <thead className="bg-muted/70 text-muted-foreground">
                    {table.getHeaderGroups().map((group) => (
                        <tr key={group.id}>
                            {group.headers.map((header) => (
                                <th key={header.id}>
                                    {flexRender(
                                        header.column.columnDef.header,
                                        header.getContext()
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
                            className={
                                'border-t hover:bg-muted/50 ' +
                                (selected?.(row.original) ? 'bg-blue-500/5' : '')
                            }
                        >
                            {row.getVisibleCells().map((cell) => (
                                <td key={cell.id}>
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
