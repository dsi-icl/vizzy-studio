import { PlusIcon, XIcon } from '@phosphor-icons/react';
import * as React from 'react';

import { preferences } from '../lib/browser-storage';
import { cn } from '../lib/utils';
import { Badge } from './badge';

type TagInputProps = {
    value: string[];
    onValueChange: (next: string[]) => void;
    placeholder?: string;
    suggestions?: string[];
    storageKey?: string;
    className?: string;
    disabled?: boolean;
};

const DEFAULT_STORAGE_KEY = 'gemma.tags.history';
const TAG_DELIMITER_KEYS = new Set(['.', ',', ';', '/']);

function normalizeTag(raw: string): string {
    return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function TagInput({
    value,
    onValueChange,
    placeholder = 'Type a tag and press Enter...',
    suggestions = [],
    storageKey = DEFAULT_STORAGE_KEY,
    className,
    disabled = false
}: TagInputProps) {
    const [inputValue, setInputValue] = React.useState('');
    const [isFocused, setIsFocused] = React.useState(false);
    const [historySuggestions, setHistorySuggestions] = React.useState<string[]>([]);
    const [activeIndex, setActiveIndex] = React.useState<number>(-1);
    const inputId = React.useId();
    const containerRef = React.useRef<HTMLLabelElement | null>(null);
    const inputRef = React.useRef<HTMLInputElement | null>(null);

    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        try {
            const raw = preferences.getItem(storageKey);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return;
            setHistorySuggestions(parsed.filter((v): v is string => typeof v === 'string'));
        } catch {
            // ignore malformed storage values
        }
    }, [storageKey]);

    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        const next = Array.from(
            new Set([...value.map(normalizeTag), ...historySuggestions.map(normalizeTag)])
        ).filter(Boolean);
        try {
            preferences.setItem(storageKey, JSON.stringify(next.slice(0, 200)));
            setHistorySuggestions(next.slice(0, 200));
        } catch {
            // ignore storage quota errors
        }
        // intentionally excludes historySuggestions to avoid writing repeatedly
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, storageKey]);

    const allSuggestions = React.useMemo(
        () =>
            Array.from(
                new Set([...suggestions.map(normalizeTag), ...historySuggestions.map(normalizeTag)])
            ).filter(Boolean),
        [suggestions, historySuggestions]
    );

    const filteredSuggestions = React.useMemo(() => {
        const query = normalizeTag(inputValue);
        return allSuggestions
            .filter((tag) => !value.includes(tag))
            .filter((tag) => (query ? tag.includes(query) : true))
            .slice(0, 8);
    }, [allSuggestions, inputValue, value]);

    // A typed tag that is new offers *Create ‘tag’* as the last row (decision 82).
    const typed = normalizeTag(inputValue);
    const offerCreate = !!typed && !value.includes(typed) && !filteredSuggestions.includes(typed);
    const rows = offerCreate ? [...filteredSuggestions, typed] : filteredSuggestions;

    React.useEffect(() => {
        setActiveIndex(-1);
    }, [inputValue]);

    const addTag = React.useCallback(
        (raw: string) => {
            const tag = normalizeTag(raw);
            if (!tag || value.includes(tag)) return;
            onValueChange([...value, tag]);
            setInputValue('');
        },
        [onValueChange, value]
    );

    const removeTag = React.useCallback(
        (tag: string) => {
            onValueChange(value.filter((t) => t !== tag));
        },
        [onValueChange, value]
    );

    const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Backspace' && inputValue.length === 0 && value.length > 0) {
            e.preventDefault();
            onValueChange(value.slice(0, -1));
            return;
        }

        if (e.key === 'ArrowDown' && rows.length > 0) {
            e.preventDefault();
            setActiveIndex((idx) => (idx + 1) % rows.length);
            return;
        }

        if (e.key === 'ArrowUp' && rows.length > 0) {
            e.preventDefault();
            setActiveIndex((idx) => (idx <= 0 ? rows.length - 1 : idx - 1));
            return;
        }

        if (e.key === 'Enter' || TAG_DELIMITER_KEYS.has(e.key)) {
            e.preventDefault();
            // A highlighted row, then an exact or only match, then the typed tag itself.
            if (activeIndex >= 0 && activeIndex < rows.length) addTag(rows[activeIndex]);
            else if (!offerCreate || filteredSuggestions.length !== 1) addTag(inputValue);
            else addTag(filteredSuggestions[0]);
        }
    };

    return (
        <label
            ref={containerRef}
            htmlFor={inputId}
            className={cn(
                'relative border border-input bg-input/30 px-2 py-2',
                isFocused && 'border-ring ring-3 ring-ring/50',
                disabled && 'pointer-events-none opacity-50',
                className
            )}
        >
            <div className="flex flex-wrap items-center gap-1.5">
                {value.map((tag) => (
                    <Badge key={tag} variant="secondary" className="h-6 gap-1 pr-1">
                        {tag}
                        <button
                            type="button"
                            aria-label={`Remove ${tag}`}
                            className="rounded-full p-0.5 hover:bg-foreground/10"
                            onClick={(e) => {
                                e.stopPropagation();
                                removeTag(tag);
                            }}
                        >
                            <XIcon className="size-3" />
                        </button>
                    </Badge>
                ))}
                <input
                    id={inputId}
                    ref={inputRef}
                    value={inputValue}
                    disabled={disabled}
                    onChange={(e) => setInputValue(e.target.value)}
                    onFocus={() => setIsFocused(true)}
                    onBlur={() => {
                        setIsFocused(false);
                    }}
                    onKeyDown={onKeyDown}
                    placeholder={value.length === 0 ? placeholder : ''}
                    className="h-6 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
                />
            </div>

            {isFocused && rows.length > 0 ? (
                <div className="absolute top-[calc(100%+6px)] left-0 z-50 w-full overflow-hidden rounded-box bg-raised p-1 shadow-pop">
                    {rows.map((tag, index) => (
                        <button
                            key={tag}
                            type="button"
                            className={cn(
                                'flex h-control w-full cursor-pointer items-center gap-2 rounded-ctl px-2 text-left text-ui text-text touch-only:h-touch',
                                index === activeIndex ? 'bg-hover' : 'hover:bg-hover'
                            )}
                            onMouseDown={(e) => {
                                e.preventDefault();
                                addTag(tag);
                            }}
                        >
                            {offerCreate && index === rows.length - 1 ? (
                                <>
                                    <PlusIcon className="size-4 shrink-0" aria-hidden />
                                    <span className="min-w-0 truncate">Create ‘{tag}’</span>
                                </>
                            ) : (
                                tag
                            )}
                        </button>
                    ))}
                </div>
            ) : null}
        </label>
    );
}
