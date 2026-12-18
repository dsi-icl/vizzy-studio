import {
    ColumnsIcon,
    ListIcon,
    SquaresFourIcon,
    RowsIcon,
    ArrowUpIcon,
    ArrowDownIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useLocalStorageValue } from '@repo/ui/hooks/use-localstorage-value';

import { z } from '~/lib/zod';

const settings = z.object({
    layout: z.enum(['table', 'compact', 'grid']),
    columnOrder: z.array(z.string()),
    columnVisibility: z.record(z.string(), z.boolean()),
    columnSizing: z.record(z.string(), z.number())
});
type Preferences = z.infer<typeof settings>;
const defaults: Preferences = {
    layout: 'table',
    columnOrder: [],
    columnVisibility: {},
    columnSizing: {}
};
export function useTableDisplay(key: string) {
    const [raw, save] = useLocalStorageValue<string>(key, '{}');
    let state = defaults;
    try {
        state = settings.safeParse(JSON.parse(raw)).data ?? defaults;
    } catch {
        /* Ignore invalid preferences from earlier versions. */
    }
    return {
        state,
        update: (patch: Partial<Preferences>) => save(JSON.stringify({ ...state, ...patch }))
    };
}
export type TableDisplay = ReturnType<typeof useTableDisplay>;
export function DisplayControls({
    display: { state, update },
    columns
}: {
    display: TableDisplay;
    columns: Record<string, string>;
}) {
    const order = [...new Set([...state.columnOrder, ...Object.keys(columns)])].filter((k) =>
        Object.hasOwn(columns, k)
    );
    function move(i: number, d: number) {
        const next = [...order];
        next.splice(i + d, 0, ...next.splice(i, 1));
        update({ columnOrder: next });
    }
    return (
        <div className="flex items-center gap-1">
            <div
                role="group"
                aria-label="Layout"
                className="inline-flex rounded-ctl border border-line-2 p-0.5"
            >
                {(['table', 'compact', 'grid'] as const).map((layout, i) => {
                    const Icon = [RowsIcon, ListIcon, SquaresFourIcon][i]!;
                    return (
                        <Button
                            key={layout}
                            size="xs"
                            variant={state.layout === layout ? 'secondary' : 'ghost'}
                            title={layout}
                            aria-label={layout + ' view'}
                            aria-pressed={state.layout === layout}
                            onClick={() => update({ layout })}
                        >
                            <Icon size={16} />
                        </Button>
                    );
                })}
            </div>
            {state.layout !== 'grid' && (
                <details className="relative">
                    <summary className="flex h-control cursor-pointer items-center gap-1.5 rounded-ctl border border-line-2 px-3 text-ui hover:bg-hover">
                        <ColumnsIcon size={16} />
                        Columns
                    </summary>
                    <div className="absolute right-0 z-30 mt-1 flex w-64 flex-col gap-2 rounded-box border border-line-2 bg-raised p-3 text-ui shadow-pop">
                        {order.map((key, i) => (
                            <div key={key} className="flex items-center gap-2">
                                <label className="flex grow items-center gap-2">
                                    <input
                                        type="checkbox"
                                        disabled={key === 'select' || key === 'name'}
                                        checked={state.columnVisibility[key] !== false}
                                        onChange={(e) =>
                                            update({
                                                columnVisibility: {
                                                    ...state.columnVisibility,
                                                    [key]: e.target.checked
                                                }
                                            })
                                        }
                                    />
                                    {columns[key]}
                                </label>
                                <button
                                    aria-label={'Move ' + columns[key] + ' up'}
                                    disabled={!i}
                                    className="p-1 disabled:opacity-20"
                                    onClick={() => move(i, -1)}
                                >
                                    <ArrowUpIcon />
                                </button>
                                <button
                                    aria-label={'Move ' + columns[key] + ' down'}
                                    disabled={i === order.length - 1}
                                    className="p-1 disabled:opacity-20"
                                    onClick={() => move(i, 1)}
                                >
                                    <ArrowDownIcon />
                                </button>
                            </div>
                        ))}
                        <button className="underline" onClick={() => update(defaults)}>
                            Reset display
                        </button>
                    </div>
                </details>
            )}
        </div>
    );
}
