import { MagnifyingGlassIcon, SlidersHorizontalIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { DateDisplay } from '@repo/ui/components/date-display';
import { Input } from '@repo/ui/components/input';
import { useState, type ReactNode } from 'react';

import type { ProjectFilters, ProjectRow } from '~/lib/projectLibrary';

export const field = 'rounded-lg border bg-background px-2 py-2 text-sm min-w-0 max-w-full';
type Props<T extends ProjectRow> = {
    filters: ProjectFilters;
    onFilter: (patch: ProjectFilters) => void;
    onReset: () => void;
    organisations: string[];
    rows: T[];
    onOpen: (row: T) => void;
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
    rows,
    onOpen,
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
    const chips = (['owner', 'tag', 'visibility', 'since', 'until'] as const).filter((k) => f[k]);
    return (
        <div className="space-y-3 text-sm [&_input[type=checkbox]]:accent-foreground">
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-52 flex-1">
                    <MagnifyingGlassIcon className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
                    <Input
                        className="h-9 rounded-lg pl-9"
                        aria-label="Search projects"
                        type="search"
                        placeholder="Search projects, descriptions, people and tags"
                        value={f.q ?? ''}
                        maxLength={200}
                        onChange={(e) => onFilter({ q: e.target.value })}
                    />
                </div>
                <select
                    className={field + ' max-w-48'}
                    aria-label="Organisation"
                    value={f.organisation ?? ''}
                    onChange={(e) => onFilter({ organisation: e.target.value || undefined })}
                >
                    <option value="">Organisation</option>
                    {organisations.map((o) => (
                        <option key={o}>{o}</option>
                    ))}
                </select>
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
                    <SlidersHorizontalIcon /> Filters
                </Button>
            </div>
            {advanced && (
                <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 xl:grid-cols-3">
                    {(['owner', 'tag', 'since', 'until'] as const).map((k, j) => (
                        <label key={k} className="grid gap-1 text-xs">
                            {
                                [
                                    'Owner email',
                                    'Exact tag',
                                    'Updated from (UTC)',
                                    'Updated through (UTC)'
                                ][j]
                            }
                            <input
                                className={field}
                                maxLength={200}
                                type={j >= 2 ? 'date' : 'text'}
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
            {(chips.length > 0 || f.q || f.organisation || f.publication) && (
                <div className="flex flex-wrap gap-2">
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
            <div className="overflow-x-auto rounded-lg border" aria-busy={loading}>
                <table className="w-full text-left text-[13px] [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-3 [&_th]:font-medium">
                    <thead className="bg-muted/70 text-muted-foreground">
                        <tr>
                            {selection && (
                                <th>
                                    <input
                                        type="checkbox"
                                        aria-label="Select this page"
                                        checked={all}
                                        disabled={selection.all || loading || !rows.length}
                                        onChange={(e) => toggle(rows, e.target.checked)}
                                    />
                                </th>
                            )}
                            <th>{sort('Project', 'name')}</th>
                            <th>Owners</th>
                            <th>Publication</th>
                            {extra && <th>{extra.heading}</th>}
                            <th>{sort('Updated', 'updatedAt')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r, index) => (
                            <tr
                                key={r.id}
                                className={
                                    'border-t hover:bg-muted/50 ' +
                                    (selection?.all || selection?.ids.has(r.id)
                                        ? 'bg-blue-500/5'
                                        : '')
                                }
                            >
                                {selection && (
                                    <td>
                                        <input
                                            type="checkbox"
                                            aria-label={'Select ' + r.name}
                                            disabled={selection.all}
                                            checked={selection.all || selection.ids.has(r.id)}
                                            onChange={(e) => {
                                                const from = rows.findIndex((x) => x.id === anchor);
                                                toggle(
                                                    (e.nativeEvent as MouseEvent).shiftKey &&
                                                        from >= 0
                                                        ? rows.slice(
                                                              Math.min(index, from),
                                                              Math.max(index, from) + 1
                                                          )
                                                        : [r],
                                                    e.target.checked
                                                );
                                                setAnchor(r.id);
                                            }}
                                        />
                                    </td>
                                )}
                                <td className="max-w-72 min-w-36 wrap-anywhere">
                                    <button
                                        className="block text-left font-semibold hover:underline"
                                        onClick={() => onOpen(r)}
                                    >
                                        {r.name}
                                    </button>
                                    <span className="text-xs text-muted-foreground">
                                        {r.authorOrganisation}
                                    </span>
                                </td>
                                <td className="max-w-48 wrap-anywhere text-muted-foreground">
                                    {r.owners.join(', ') || 'Unassigned'}
                                </td>
                                <td>
                                    <Publication row={r} />
                                </td>
                                {extra && <td>{extra.render(r)}</td>}
                                <td className="text-muted-foreground">
                                    <DateDisplay value={r.updatedAt} />
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {!rows.length && (
                    <div className="p-8 text-center text-muted-foreground">
                        {loading ? 'Loading projects…' : 'No projects found'}
                    </div>
                )}
            </div>
            <div className="flex items-center justify-end gap-3">
                <Button
                    size="sm"
                    variant="outline"
                    disabled={!previous || loading}
                    onClick={previous}
                >
                    Previous
                </Button>{' '}
                <span>Page {page}</span>
                <Button size="sm" variant="outline" disabled={!next || loading} onClick={next}>
                    Next
                </Button>
            </div>
        </div>
    );
}
