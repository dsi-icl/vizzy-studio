import { CheckIcon, PlusIcon } from '@phosphor-icons/react';
import * as React from 'react';

import { cn } from '../lib/utils';
import { Input } from './input';

export type PickOption = {
    value: string;
    label: string;
    /** Extra words the search also matches, such as a full folder path. */
    keywords?: string;
    icon?: React.ReactNode;
    /** Indent for nested items (collections, folders). */
    depth?: number;
    /** Quiet text at the end of the row, such as "Here now". */
    hint?: React.ReactNode;
};

/**
 * Pick from a list, or make a new one in place (decision 82). The search field filters the list;
 * a name that does not exist adds *Create ‘name’* as the last row. Enter picks an exact match,
 * the only match, or Create. Arrow keys move through the rows. `createExtra` (the quiet *Inside*
 * choice for nested items) shows only while Create is offered.
 */
export function PickOrCreate({
    options,
    onPick,
    onCreate,
    canCreate = (name) => name.length > 0,
    isSelected,
    label,
    placeholder = label,
    createExtra,
    disabled,
    inputRef,
    className,
    listClassName
}: {
    options: PickOption[];
    onPick: (value: string) => void;
    /** Leave out when the person may not create one here. */
    onCreate?: (name: string) => void;
    /** Whether a typed name may be created, beyond not matching an existing one. */
    canCreate?: (name: string) => boolean;
    isSelected?: (value: string) => boolean;
    /** The search field's accessible name, such as "Find or name a folder". */
    label: string;
    placeholder?: string;
    createExtra?: React.ReactNode;
    disabled?: boolean;
    inputRef?: React.Ref<HTMLInputElement>;
    className?: string;
    listClassName?: string;
}) {
    const [term, setTerm] = React.useState('');
    const list = React.useRef<HTMLUListElement>(null);
    const name = term.trim().replace(/\s+/g, ' ');
    const lower = name.toLowerCase();
    const matches = lower
        ? options.filter((o) => (o.label + ' ' + (o.keywords ?? '')).toLowerCase().includes(lower))
        : options;
    const exact = options.find(
        (o) => o.label.toLowerCase() === lower || o.keywords?.toLowerCase() === lower
    );
    const creating = !!onCreate && !!name && !exact && canCreate(name);

    const pick = (value: string) => {
        setTerm('');
        onPick(value);
    };
    const create = () => {
        if (!creating) return;
        setTerm('');
        onCreate(name);
    };
    const move = (from: Element | null, step: 1 | -1) => {
        const rows = [...(list.current?.querySelectorAll('button') ?? [])];
        const i = from ? rows.indexOf(from as HTMLButtonElement) : -1;
        const next = rows[i + step];
        if (next) next.focus();
        else if (step === -1) list.current?.parentElement?.querySelector('input')?.focus();
    };

    const arrows = (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        move(e.currentTarget, e.key === 'ArrowDown' ? 1 : -1);
    };
    const row =
        'flex h-control w-full items-center gap-2 rounded-ctl pr-3 text-left outline-accent hover:bg-hover focus-visible:outline-2 disabled:opacity-55 aria-pressed:font-medium touch-only:h-touch';
    return (
        <div className={cn('flex flex-col gap-2', className)}>
            <Input
                ref={inputRef}
                aria-label={label}
                placeholder={placeholder}
                value={term}
                autoComplete="off"
                maxLength={120}
                disabled={disabled}
                onChange={(e) => setTerm(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        move(null, 1);
                    }
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    if (exact) pick(exact.value);
                    else if (matches.length === 1) pick(matches[0].value);
                    else create();
                }}
            />
            <ul
                ref={list}
                aria-label="Matches"
                className={cn('flex max-h-64 flex-col gap-0.5 overflow-y-auto', listClassName)}
            >
                {matches.map((o) => {
                    const selected = isSelected?.(o.value);
                    return (
                        <li key={o.value || '*'}>
                            <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={isSelected ? !!selected : undefined}
                                onClick={() => pick(o.value)}
                                onKeyDown={arrows}
                                style={{ paddingLeft: 12 + (o.depth ?? 0) * 16 }}
                                className={row}
                            >
                                {o.icon}
                                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                                {o.hint ? <span className="text-text-3">{o.hint}</span> : null}
                                {selected ? <CheckIcon className="shrink-0" aria-hidden /> : null}
                            </button>
                        </li>
                    );
                })}
                {creating ? (
                    <li>
                        <button
                            type="button"
                            disabled={disabled}
                            onClick={create}
                            onKeyDown={arrows}
                            className={cn(row, 'pl-3')}
                        >
                            <PlusIcon className="size-4 shrink-0" aria-hidden />
                            <span className="min-w-0 flex-1 truncate">Create ‘{name}’</span>
                        </button>
                    </li>
                ) : null}
                {name && !matches.length && !creating ? (
                    <li className="px-3 py-2 text-text-2">Nothing matches</li>
                ) : null}
            </ul>
            {creating ? createExtra : null}
        </div>
    );
}
