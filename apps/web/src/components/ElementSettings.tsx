import { Button } from '@repo/ui/components/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@repo/ui/components/dialog';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { valuesFor, type Definitions, type Values } from '~/lib/programParameters';
import type { LayerWithEditorState } from '~/lib/types';
import { workspace } from '~/lib/workspaceClient';

import { useSourceLink } from './editor/editorLink';

type Entry = { name: string; path: string; fields: Definitions; error?: string };
export function ElementSettings({
    layer,
    project
}: {
    layer: Extract<LayerWithEditorState, { type: 'web' }>;
    project: string;
}) {
    const branch = useEditorStore((s) => s.workspaceBranch);
    const workspaceId = branch ? project + ':' + branch : project;
    const name = layer.url.slice('vizzy:element/'.length);
    // Same tab: Split opens this element's file under the slide.
    const source = useSourceLink(project, { entry: 'element/' + name });
    const [open, setOpen] = useState(false);
    const [entry, setEntry] = useState<Entry>();
    const [values, setValues] = useState<Values>({});
    const [original, setOriginal] = useState<string>();
    const [error, setError] = useState('');
    async function show() {
        setOpen(true);
        setError('');
        setEntry(undefined);
        setValues(layer.programValues ?? {});
        setOriginal(JSON.stringify(layer.programValues));
        try {
            const catalog = await workspace<{ entries: Entry[] }>(workspaceId, 'elements');
            const selected = catalog.entries.find((e) => e.name === name);
            if (!selected) throw Error('This element is missing from the workspace.');
            setEntry(selected);
        } catch (e) {
            setError((e as Error).message);
        }
    }
    function apply() {
        if (!entry || entry.error) return;
        try {
            const store = useEditorStore.getState();
            const latest = store.layers.get(layer.numericId);
            if (
                latest?.type !== 'web' ||
                latest.url !== layer.url ||
                JSON.stringify(latest.programValues) !== original
            )
                throw Error('This element changed. Reopen settings before applying.');
            valuesFor(entry.fields, values);
            const updated = { ...latest, programValues: values };
            store.upsertLayer(updated);
            EditorEngine.getInstance().sendJSON({
                type: 'upsert_layer',
                origin: 'editor:element_settings',
                layer: updated
            });
            store.markDirty();
            setOpen(false);
        } catch (e) {
            setError((e as Error).message);
        }
    }
    return (
        <>
            <Button variant="outline" onClick={show}>
                Settings…
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-h-[85vh] overflow-y-auto">
                    <DialogTitle>{name} settings</DialogTitle>
                    <DialogDescription>
                        Changes apply to this placement. Unchanged fields follow the defaults in
                        each build.
                    </DialogDescription>
                    {!entry && !error && <p>Loading fields…</p>}
                    {entry && !entry.error && !Object.keys(entry.fields).length && (
                        <p>This element declares no settings.</p>
                    )}
                    {Object.entries(entry?.fields ?? {}).map(([key, field]) => {
                        const value = values[key] ?? field.default;
                        const change = (v: Values[string]) =>
                            setValues((old) => ({ ...old, [key]: v }));
                        return (
                            <label key={key} className="grid gap-1 text-sm">
                                {field.label ?? key}
                                {typeof field.default === 'boolean' ? (
                                    <input
                                        type="checkbox"
                                        checked={value === true}
                                        onChange={(e) => change(e.target.checked)}
                                    />
                                ) : (
                                    <input
                                        className="rounded border bg-background p-2"
                                        type={typeof field.default === 'number' ? 'number' : 'text'}
                                        maxLength={4096}
                                        min={field.min}
                                        max={field.max}
                                        step="any"
                                        value={
                                            typeof value === 'number' && Number.isNaN(value)
                                                ? ''
                                                : String(value)
                                        }
                                        onChange={(e) =>
                                            change(
                                                typeof field.default === 'number'
                                                    ? e.target.valueAsNumber
                                                    : e.target.value
                                            )
                                        }
                                    />
                                )}
                            </label>
                        );
                    })}
                    {(error || entry?.error) && <p role="alert">{error || entry?.error}</p>}
                    <Link
                        {...source}
                        className="text-sm underline"
                        onClick={() => {
                            source.onClick();
                            setOpen(false);
                        }}
                    >
                        Edit source
                    </Link>
                    <div className="flex justify-end gap-2">
                        <Button
                            variant="outline"
                            onClick={() => {
                                setValues({});
                                setError('');
                            }}
                        >
                            Reset to defaults
                        </Button>
                        <Button disabled={!entry || !!entry.error} onClick={apply}>
                            Apply settings
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
