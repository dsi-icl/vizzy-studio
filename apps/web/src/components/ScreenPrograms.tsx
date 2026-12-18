import { Button } from '@repo/ui/components/button';
import { Checkbox } from '@repo/ui/components/checkbox';
import { Input } from '@repo/ui/components/input';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { NewTabAnchor } from '~/components/NewTabLink';
import { useEditorStore } from '~/lib/editorStore';
import type { Definitions } from '~/lib/programParameters';
import type { ScreenProgram } from '~/lib/types';
import { scaffold } from '~/lib/workspace';
import { workspace } from '~/lib/workspaceClient';

import { Row } from './editor/AppearanceFields';

export type ScreenCatalog = {
    version: number;
    usage: Array<{ entry: string; stage: string; commit: string; slide: string }>;
    entries: Array<{ name: string; path: string; fields: Definitions; error?: string }>;
};
export type ScreenEntry = ScreenCatalog['entries'][number];

/** The project's screen programs, read from its source once `load` is true. */
export function useScreenCatalog(project: string, load = true) {
    const branch = useEditorStore((s) => s.workspaceBranch);
    const source = branch ? project + ':' + branch : project;
    const query = useQuery({
        queryKey: ['screen-catalog', source],
        queryFn: () => workspace<ScreenCatalog>(source, 'backgrounds'),
        enabled: load,
        retry: false
    });
    const catalog = query.data;

    /** Writes a new screen file from the template, then reads the catalogue again. */
    const create = async (name: string) => {
        if (!catalog) throw Error('The project source is not loaded yet');
        if (catalog.entries.some((e) => e.name === name)) throw Error('Choose a new name');
        const file = scaffold('slide', name);
        await workspace(source, 'files/' + file.path, 'PUT', {
            version: catalog.version,
            text: file.text
        });
        await query.refetch();
    };

    return {
        catalog,
        error: query.error?.message ?? '',
        busy: query.isFetching,
        create,
        branch
    };
}

/** Where else a screen program runs: slides of this version, then other formats' heads. */
export function screenUsage(catalog: ScreenCatalog | undefined, name: string) {
    const { slides, commitId } = useEditorStore.getState();
    return [
        ...slides
            .filter((s) => s.program?.kind === 'slide' && s.program.name === name)
            .map((s) => s.name),
        ...(catalog?.usage ?? [])
            .filter((u) => u.commit !== commitId && u.entry === name)
            .map((u) => u.stage + ' / ' + u.slide)
    ];
}

export function sourceHref(project: string, branch: string | null | undefined, path: string) {
    return (
        '/quarry/projects/' +
        project +
        '/source?' +
        (branch ? 'branch=' + branch + '&' : '') +
        'file=' +
        encodeURIComponent(path)
    );
}

/**
 * A screen program's settings: cue, restart on entry, its declared parameters with a reset, and
 * a link to its source. Shared by the slide background and *Add from Code*.
 */
export function ScreenProgramFields({
    project,
    branch,
    entry,
    value,
    used,
    onChange
}: {
    project: string;
    branch: string | null | undefined;
    entry: ScreenEntry;
    value: ScreenProgram;
    used: string[];
    onChange: (next: ScreenProgram) => void;
}) {
    return (
        <>
            <div className="flex justify-between gap-3 text-text-2">
                <span className="min-w-0 truncate">Used on {used.join(', ') || 'no slides'}</span>
                <NewTabAnchor
                    className="shrink-0 underline"
                    href={sourceHref(project, branch, entry.path)}
                >
                    Open source
                </NewTabAnchor>
            </div>
            <Row label="Slide cue">
                <Input
                    aria-label="Slide cue"
                    maxLength={256}
                    value={value.cue ?? ''}
                    onChange={(e) => onChange({ ...value, cue: e.target.value })}
                />
            </Row>
            <label className="flex items-center gap-2">
                <Checkbox
                    checked={!!value.restart}
                    onCheckedChange={(restart) => onChange({ ...value, restart })}
                />
                Restart on entry
            </label>
            <p className="text-text-2">
                By default the same background keeps running between slides.
            </p>
            {Object.entries(entry.fields).map(([key, field]) => {
                const current = value.parameters?.[key] ?? field.default;
                const label = field.label ?? key;
                const set = (next: string | number | boolean) =>
                    onChange({ ...value, parameters: { ...value.parameters, [key]: next } });
                return typeof field.default === 'boolean' ? (
                    <label key={key} className="flex items-center gap-2">
                        <Checkbox checked={current === true} onCheckedChange={set} />
                        {label}
                    </label>
                ) : (
                    <Row key={key} label={label}>
                        <Input
                            aria-label={label}
                            type={typeof field.default === 'number' ? 'number' : 'text'}
                            min={field.min}
                            max={field.max}
                            step="any"
                            maxLength={4096}
                            value={
                                typeof current === 'number' && Number.isNaN(current)
                                    ? ''
                                    : String(current)
                            }
                            onChange={(e) =>
                                set(
                                    typeof field.default === 'number'
                                        ? e.target.valueAsNumber
                                        : e.target.value
                                )
                            }
                        />
                    </Row>
                );
            })}
            {Object.keys(value.parameters ?? {}).length > 0 && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="self-start"
                    onClick={() => onChange({ ...value, parameters: {} })}
                >
                    Reset parameters
                </Button>
            )}
        </>
    );
}

/** Name a new screen file and create it from the template. */
export function NewScreenFile({
    disabled,
    onCreate,
    onCancel
}: {
    disabled?: boolean;
    onCreate: (name: string) => Promise<void>;
    /** Given where the field was opened on request: Escape closes it. */
    onCancel?: () => void;
}) {
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    return (
        <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
                e.preventDefault();
                setBusy(true);
                void onCreate(name)
                    .then(() => setName(''))
                    .finally(() => setBusy(false));
            }}
        >
            <Input
                aria-label="New screen name"
                autoFocus={!!onCancel}
                value={name}
                onKeyDown={(e) => {
                    if (e.key === 'Escape' && onCancel) onCancel();
                }}
                placeholder="Globe"
                onChange={(e) => setName(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={!name || busy || disabled}>
                Create file
            </Button>
        </form>
    );
}
