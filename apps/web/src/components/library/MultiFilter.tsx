import { CaretDownIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { Popover, PopoverTrigger, PopoverContent, PopoverTitle } from '@repo/ui/components/popover';
import { useState, type ReactNode } from 'react';

export function MultiFilter({
    label,
    choices,
    selection,
    onChange,
    children
}: {
    label: string;
    choices: string[];
    selection: string[];
    onChange: (next: string[]) => void;
    children?: ReactNode;
}) {
    const [query, setQuery] = useState('');
    const needle = query.trim().toLowerCase();
    const options = [...new Set([...selection, ...choices])].filter((item) =>
        item.toLowerCase().includes(needle)
    );
    return (
        <Popover
            onOpenChange={(open) => {
                if (!open) setQuery('');
            }}
        >
            <PopoverTrigger
                render={
                    <Button
                        variant={selection.length ? 'secondary' : 'outline'}
                        aria-label={label}
                    />
                }
            >
                {label}
                {selection.length > 0 && (
                    <span className="rounded-[4px] bg-press px-1.5 font-mono text-xs">
                        {selection.length}
                    </span>
                )}
                <CaretDownIcon />
            </PopoverTrigger>
            <PopoverContent align="start" className="max-w-[92vw] gap-2 rounded-xl p-3">
                <div className="flex items-center justify-between">
                    <PopoverTitle className="text-body">{label}</PopoverTitle>
                    {selection.length > 0 && (
                        <button
                            className="text-ui text-text-2 underline hover:text-text"
                            onClick={() => onChange([])}
                        >
                            Clear selection
                        </button>
                    )}
                </div>
                <Input
                    type="search"
                    placeholder={'Find ' + label.toLowerCase()}
                    aria-label={'Find ' + label.toLowerCase()}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
                <div className="max-h-56 overflow-auto">
                    {options.slice(0, 100).map((item) => {
                        const checked = selection.includes(item);
                        return (
                            <label
                                key={item}
                                className="flex min-h-9 cursor-pointer items-center gap-2 rounded-ctl px-2 text-ui wrap-anywhere hover:bg-hover"
                            >
                                <input
                                    type="checkbox"
                                    className="accent-foreground"
                                    disabled={!checked && selection.length >= 100}
                                    checked={checked}
                                    onChange={() =>
                                        onChange(
                                            checked
                                                ? selection.filter((i) => i !== item)
                                                : [...selection, item]
                                        )
                                    }
                                />
                                {item}
                            </label>
                        );
                    })}
                    {!options.length && <p className="p-2 text-ui text-text-2">No matches</p>}
                    {options.length > 100 && (
                        <div className="p-2 text-ui text-text-2">
                            Showing 100 of {options.length}. Type to narrow the list.
                        </div>
                    )}
                </div>
                {children}
            </PopoverContent>
        </Popover>
    );
}
