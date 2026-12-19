import {
    tableFeatures,
    sortFn_alphanumeric,
    sortFn_text,
    sortFn_datetime,
    sortFn_basic,
    columnFilteringFeature,
    globalFilteringFeature,
    rowSortingFeature,
    columnOrderingFeature,
    columnVisibilityFeature,
    columnSizingFeature,
    columnResizingFeature,
    createFilteredRowModel,
    createSortedRowModel,
    filterFn_includesString,
    filterFn_equalsString,
    type ColumnDef,
    type RowData
} from '@tanstack/react-table';

export const features = tableFeatures({
    columnFilteringFeature,
    globalFilteringFeature,
    rowSortingFeature,
    columnOrderingFeature,
    columnVisibilityFeature,
    columnSizingFeature,
    columnResizingFeature,
    filteredRowModel: createFilteredRowModel(),
    sortedRowModel: createSortedRowModel(),
    sortFns: {
        alphanumeric: sortFn_alphanumeric,
        text: sortFn_text,
        datetime: sortFn_datetime,
        basic: sortFn_basic
    },
    filterFns: { includesString: filterFn_includesString, equalsString: filterFn_equalsString }
});
export type ResourceColumn<T extends RowData> = ColumnDef<typeof features, T>;
