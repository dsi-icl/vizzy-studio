import { CodeIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Dialog, DialogTitle, DialogContent, DialogDescription } from '@repo/ui/components/dialog';
import { TipButton } from '@repo/ui/components/tip-button';
import { useState } from 'react';

import { NewTabAnchor } from '~/components/NewTabLink';
import { useEditorStore } from '~/lib/editorStore';
import { valuesFor, type Definitions } from '~/lib/programParameters';
import type { SlideProgram } from '~/lib/types';
import { scaffold } from '~/lib/workspace';
import { workspace } from '~/lib/workspaceClient';

type Catalog = {
    version: number;
    usage: Array<{ entry: string; stage: string; commit: string; slide: string }>;
    entries: Array<{ name: string; path: string; fields: Definitions; error?: string }>;
};
const input = 'block w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm';
/**
 * A slide's live background (prototype S05/live-background) and *Add from Code*
 * (S05/add-from-code): `action` chooses which one the trigger opens.
 */
export function BackgroundPicker({
    project,
    id,
    action
}: {
    project: string;
    id: string;
    action: 'add' | 'edit';
}) {
    const branch = useEditorStore((s) => s.workspaceBranch);
    const source = branch ? project + ':' + branch : project;
    const slides = useEditorStore((s) => s.slides);
    const slide = slides.find((s) => s.id === id);
    const [mode, setMode] = useState<'add' | 'edit'>();
    const [catalog, setCatalog] = useState<Catalog>();
    const [draft, setDraft] = useState<SlideProgram>();
    const [original, setOriginal] = useState<SlideProgram>();
    const [name, setName] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const entry = catalog?.entries.find((e) => e.name === draft?.name);
    const commit = useEditorStore((s) => s.commitId);
    const used = [
        ...slides.filter((s) => s.program?.name === entry?.name && entry).map((s) => s.name),
        ...(catalog?.usage ?? [])
            .filter((u) => u.commit !== commit && u.entry === entry?.name)
            .map((u) => u.stage + ' / ' + u.slide)
    ];
    async function open(action: 'add' | 'edit') {
        setMode(action);
        setError('');
        setName('');
        setCatalog(undefined);
        setBusy(true);
        setOriginal(slide?.program);
        setDraft(action === 'edit' ? slide?.program : undefined);
        try {
            setCatalog(await workspace<Catalog>(source, 'backgrounds'));
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function create() {
        if (!catalog) return;
        setBusy(true);
        setError('');
        try {
            const file = scaffold('slide', name);
            if (catalog.entries.some((e) => e.name === name)) throw Error('Choose a new name');
            await workspace(source, 'files/' + file.path, 'PUT', {
                version: catalog.version,
                text: file.text
            });
            setCatalog(await workspace<Catalog>(source, 'backgrounds'));
            setDraft({ kind: 'slide', name });
            setName('');
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    function save() {
        try {
            if (
                !slide ||
                (mode === 'edit' && JSON.stringify(slide.program) !== JSON.stringify(original))
            )
                throw Error('This slide changed. Reopen its background settings.');
            if (draft && (!entry || entry.error))
                throw Error('Choose a valid source or remove the background.');
            const program =
                draft && entry
                    ? { ...draft, parameters: valuesFor(entry.fields, draft.parameters) }
                    : undefined;
            if (mode === 'add') useEditorStore.getState().addSlide(program);
            else useEditorStore.getState().setBackground(id, program);
            setMode(undefined);
        } catch (e) {
            setError((e as Error).message);
        }
    }
    if (!slide) return null;
    return (
        <>
            {action === 'add' ? (
                <TipButton
                    tip="Add a slide that runs a screen program"
                    aria-label="Add from Code"
                    onClick={() => void open('add')}
                >
                    <CodeIcon />
                </TipButton>
            ) : (
                <Button variant="outline" onClick={() => void open('edit')}>
                    {slide.program ? 'Change…' : 'Choose…'}
                </Button>
            )}
            <Dialog
                open={!!mode}
                onOpenChange={(v) => {
                    if (!v) setMode(undefined);
                }}
            >
                <DialogContent className="flex max-h-[85dvh] w-[calc(100vw-2rem)] max-w-md flex-col gap-4 overflow-y-auto p-5 wrap-anywhere sm:p-6">
                    <div className="space-y-1">
                        <DialogTitle>
                            {mode === 'add' ? 'Add slide from Code' : 'Slide background'}
                        </DialogTitle>
                        <DialogDescription>
                            {mode === 'add'
                                ? 'Insert a new slide after ' + slide.name + '.'
                                : 'Choose what runs behind the layers on ' + slide.name + '.'}
                        </DialogDescription>
                    </div>
                    <label className="flex flex-col gap-1.5 text-sm font-medium">
                        Screen program
                        <select
                            className={input}
                            value={draft?.name ?? ''}
                            disabled={busy}
                            onChange={(e) => {
                                setError('');
                                setDraft(
                                    e.target.value
                                        ? { kind: 'slide', name: e.target.value }
                                        : undefined
                                );
                            }}
                        >
                            <option value="">
                                {mode === 'edit' ? 'None' : 'Select a program'}
                            </option>
                            {draft && !entry && (
                                <option value={draft.name}>{draft.name} (missing)</option>
                            )}
                            {catalog?.entries.map((e) => (
                                <option key={e.path} value={e.name}>
                                    {e.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    {draft && entry && (
                        <>
                            <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                                <span>Used on {used.join(', ') || 'no slides'}</span>
                                <NewTabAnchor
                                    className="shrink-0 underline"
                                    href={
                                        '/quarry/projects/' +
                                        project +
                                        '/source?' +
                                        (branch ? 'branch=' + branch + '&' : '') +
                                        'file=' +
                                        encodeURIComponent(entry.path)
                                    }
                                >
                                    Open source
                                </NewTabAnchor>
                            </div>
                            <label>
                                Slide cue
                                <input
                                    maxLength={256}
                                    className={input}
                                    value={draft.cue ?? ''}
                                    onChange={(e) => setDraft({ ...draft, cue: e.target.value })}
                                />
                            </label>
                            <label className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    checked={!!draft.restart}
                                    onChange={(e) =>
                                        setDraft({ ...draft, restart: e.target.checked })
                                    }
                                />
                                Restart on entry
                            </label>
                            <p className="text-xs text-muted-foreground">
                                By default the same background keeps running between slides.
                            </p>
                            {Object.entries(entry.fields).map(([key, field]) => {
                                const value = draft.parameters?.[key] ?? field.default;
                                return (
                                    <label key={key}>
                                        {field.label ?? key}
                                        <input
                                            className={typeof value === 'boolean' ? 'ml-2' : input}
                                            type={
                                                typeof value === 'boolean'
                                                    ? 'checkbox'
                                                    : typeof value === 'number'
                                                      ? 'number'
                                                      : 'text'
                                            }
                                            min={field.min}
                                            max={field.max}
                                            step="any"
                                            maxLength={4096}
                                            checked={typeof value === 'boolean' ? value : undefined}
                                            value={
                                                typeof value === 'boolean'
                                                    ? undefined
                                                    : typeof value === 'number' &&
                                                        Number.isNaN(value)
                                                      ? ''
                                                      : value
                                            }
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    parameters: {
                                                        ...draft.parameters,
                                                        [key]:
                                                            typeof field.default === 'boolean'
                                                                ? e.target.checked
                                                                : typeof field.default === 'number'
                                                                  ? e.target.valueAsNumber
                                                                  : e.target.value
                                                    }
                                                })
                                            }
                                        />
                                    </label>
                                );
                            })}
                            {Object.keys(draft.parameters ?? {}).length > 0 && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setDraft({ ...draft, parameters: {} })}
                                >
                                    Reset parameters
                                </Button>
                            )}
                        </>
                    )}
                    <details>
                        <summary className="cursor-pointer text-sm">
                            Create a new screen file
                        </summary>
                        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                                aria-label="New screen name"
                                className={input}
                                value={name}
                                placeholder="Globe"
                                onChange={(e) => setName(e.target.value)}
                            />
                            <Button disabled={!name || busy || !catalog} onClick={create}>
                                Create file
                            </Button>
                        </div>
                    </details>
                    {(error || entry?.error) && (
                        <p role="alert" className="text-sm text-destructive">
                            {error || entry?.error}
                        </p>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button variant="outline" onClick={() => setMode(undefined)}>
                            Cancel
                        </Button>
                        <Button
                            onClick={save}
                            disabled={busy || (!!draft && !entry) || (mode === 'add' && !draft)}
                        >
                            {mode === 'add' ? 'Insert slide' : 'Apply background'}
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
