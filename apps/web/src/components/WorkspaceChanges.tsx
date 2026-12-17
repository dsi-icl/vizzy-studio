import { Button } from '@repo/ui/components/button';
import { diffLines } from 'diff';
import { useMemo, useRef, useState } from 'react';

import { mergeDraft } from '~/lib/draftMerge';
import { workspace, type Tree } from '~/lib/workspaceClient';

type Source = {
    movedTo?: string;
    revision?: string;
    version: number;
    commit: string;
    lastPush?: Tree['lastPush'];
    resolvedBy?: string;
};
export type Snapshot = Source &
    (
        | { unavailable?: never; seed: string; update: string; text: string; pristine: boolean }
        | { unavailable: 'deleted' | 'large'; text?: never }
    );
export type Change = {
    recovered?: boolean;
    result?: string;
    path: string;
    before: string;
    local?: string;
    incoming: Snapshot;
};

export function snapshot(id: string, path: string) {
    return workspace<Snapshot>(id, 'files/' + path + '?review=1');
}

// Bound both diff work and DOM size for generated or minified sources.
function Difference({ before, after, label }: { before: string; after: string; label: string }) {
    const parts = useMemo(
        () => diffLines(before, after, { timeout: 75, maxEditLength: 1000 }),
        [before, after]
    );
    return (
        <section className="min-w-0">
            <h4 className="mb-2 font-medium">{label}</h4>
            <pre className="max-h-[32vh] overflow-auto rounded border bg-muted/20 text-xs leading-5">
                {before === after ? (
                    'No text changes'
                ) : parts ? (
                    parts.map((part, index) => {
                        const sign = part.removed ? '- ' : part.added ? '+ ' : '  ';
                        return (
                            <span
                                key={index}
                                className={
                                    part.removed
                                        ? 'bg-red-500/15'
                                        : part.added
                                          ? 'bg-emerald-500/15'
                                          : ''
                                }
                            >
                                {sign + part.value.replace(/\n(?!$)/g, '\n' + sign)}
                                {!part.value.endsWith('\n') ? '  [no final newline]\n' : ''}
                            </span>
                        );
                    })
                ) : (
                    <>
                        Diff too large. Showing full text.{'\n'}
                        {after}
                    </>
                )}
            </pre>
        </section>
    );
}

function attribution(file: Snapshot) {
    if (file.resolvedBy) return file.resolvedBy + ' reconciled this file in Studio.';
    const push = file.lastPush;
    if (push && push.commit === file.commit)
        return push.by + ' pushed ' + push.commit.slice(0, 8) + '.';
    return file.commit
        ? 'Shared version based on ' + file.commit.slice(0, 8) + '.'
        : 'The shared draft changed.';
}

export function WorkspaceChanges({
    id,
    change,
    tree,
    persist,
    finish,
    dismiss
}: {
    id: string;
    change: Change;
    tree: Tree;
    persist: (target: string, result?: string) => void;
    finish: (next: Snapshot | Tree, target: string) => void;
    dismiss: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const { before, local, path } = change;
    const conflict = local !== undefined;
    const [file, setFile] = useState(change.incoming);
    const [target, setTarget] = useState(path);
    const [manual, setManual] = useState(change.result);
    const suggestion = useMemo(
        () =>
            local === undefined || file.unavailable
                ? undefined
                : mergeDraft(before, local, file.text),
        [before, local, file]
    );
    const result = manual ?? suggestion ?? file.text ?? '';
    function setResult(value: string) {
        setManual(value);
        persist(target, value);
    }
    const [error, setError] = useState('');
    const [compare, setCompare] = useState(false);
    const [saving, setSaving] = useState(false);
    const [rejected, setRejected] = useState(false);
    const current = tree.files.find((entry) => entry.path === target);
    const stale =
        rejected ||
        (tree.version > file.version &&
            (!file.revision || file.revision !== (current?.revision ?? current?.hash)));
    const large = file.unavailable === 'large';
    const deleted = file.unavailable === 'deleted';
    async function review(destination = target) {
        setSaving(true);
        try {
            const next = await snapshot(id, destination);
            if (destination !== target) {
                if (!conflict) {
                    finish(next, destination);
                    return;
                }
                setTarget(destination);
                persist(destination, manual);
            }
            setFile(next);
            setRejected(false);
            setError('');
        } catch {
            setError('Could not load the latest file. Your edits are still here.');
        } finally {
            setSaving(false);
        }
    }
    async function save() {
        setSaving(true);
        setError('');
        try {
            finish(
                await workspace<Tree>(id, 'files/' + target, 'PUT', {
                    text: result,
                    version: file.version,
                    revision: file.revision,
                    resolve: true
                }),
                target
            );
        } catch (e) {
            if ((e as { status?: number }).status === 409) setRejected(true);
            else setError((e as Error).message);
        } finally {
            setSaving(false);
        }
    }
    function download() {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([local ?? before], { type: 'text/plain' }));
        a.download = path.split('/').at(-1) ?? 'source.txt';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    return (
        <>
            <output className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs">
                <span className="min-w-0 flex-1 break-words">
                    <strong>{path}</strong>{' '}
                    {conflict
                        ? 'has conflicting edits. Autosave paused.'
                        : deleted
                          ? 'was deleted.'
                          : large
                            ? 'is now too large to edit.'
                            : 'updated automatically.'}{' '}
                    {attribution(file)}
                </span>
                <Button
                    size="xs"
                    variant={conflict ? 'default' : 'outline'}
                    onClick={() => dialog.current?.showModal()}
                >
                    {conflict ? 'Resolve conflict' : 'View changes'}
                </Button>
                {file.movedTo && (
                    <Button
                        size="xs"
                        variant="outline"
                        disabled={saving}
                        onClick={() => review(file.movedTo)}
                    >
                        {conflict ? 'Review move to ' : 'Open '}
                        {file.movedTo}
                    </Button>
                )}
                {!conflict && (
                    <Button size="xs" variant="ghost" onClick={dismiss}>
                        Dismiss
                    </Button>
                )}
            </output>
            <dialog
                ref={dialog}
                aria-label="Review file changes"
                className="fixed inset-0 m-auto max-h-[92dvh] w-[95vw] max-w-6xl space-y-4 overflow-y-auto rounded-xl border bg-background p-5 text-sm text-foreground shadow-xl backdrop:bg-black/40"
            >
                <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-semibold break-all">{target}</h3>
                    <Button variant="outline" size="sm" onClick={() => dialog.current?.close()}>
                        Close
                    </Button>
                </div>
                <p>
                    {attribution(file)} Changes are relative to the last version synced in this tab.
                </p>
                {conflict && (
                    <p>
                        {change.recovered ? 'Recovered from this browser. ' : ''}Your edits are
                        private until you save the shared draft.
                    </p>
                )}
                <div className={conflict ? 'grid gap-4 md:grid-cols-2' : ''}>
                    {conflict && (
                        <Difference before={before} after={local} label="Your unsent edits" />
                    )}
                    {large ? (
                        <p>
                            This file now exceeds the editor limit. Reconcile it locally with Git.
                        </p>
                    ) : (
                        <Difference
                            before={before}
                            after={file.text ?? ''}
                            label={
                                deleted ? 'Deleted from the branch' : 'Shared file at this update'
                            }
                        />
                    )}
                </div>
                {file.movedTo && (
                    <Button size="sm" disabled={saving} onClick={() => review(file.movedTo)}>
                        Review renamed file · {file.movedTo}
                    </Button>
                )}
                {conflict &&
                    !large &&
                    suggestion !== undefined &&
                    manual === undefined &&
                    suggestion !== file.text && (
                        <p role="note">
                            Independent edits have been combined. Check the proposed result before
                            sharing it.
                        </p>
                    )}
                {conflict && !large && (
                    <label className="block font-medium">
                        Combined result
                        <textarea
                            spellCheck={false}
                            className="mt-2 block h-44 w-full resize-y rounded border bg-background p-3 font-mono text-xs"
                            value={result}
                            disabled={saving}
                            onChange={(e) => setResult(e.target.value)}
                        />
                        <span className="text-xs font-normal text-muted-foreground">
                            {deleted
                                ? 'Restoring creates a shared draft at the original path.'
                                : 'Saving replaces the shared file with this text. Check that it includes everyone’s changes.'}
                        </span>
                    </label>
                )}
                {error && <p role="alert">{error}</p>}
                {conflict && !large && result !== (file.text ?? '') && (
                    <details onToggle={(e) => setCompare(e.currentTarget.open)}>
                        <summary className="cursor-pointer font-medium">
                            Compare result with shared file
                        </summary>
                        {compare && (
                            <Difference
                                before={file.text ?? ''}
                                after={result}
                                label="Changes you will share"
                            />
                        )}
                    </details>
                )}
                {conflict && stale && (
                    <div
                        role="alert"
                        className="flex flex-wrap items-center gap-2 rounded border p-3"
                    >
                        The shared version changed again. Review the latest version before deciding.
                        Your edits are preserved.
                        <Button size="sm" disabled={saving} onClick={() => review()}>
                            Review latest
                        </Button>
                    </div>
                )}
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={download}>
                        {conflict ? 'Download my edits' : 'Download previous file'}
                    </Button>
                    {conflict && (
                        <>
                            {!large && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={saving}
                                    onClick={() => setResult(local)}
                                >
                                    Copy my version into result
                                </Button>
                            )}
                            <Button
                                className="ml-auto"
                                variant="outline"
                                size="sm"
                                disabled={saving || stale}
                                onClick={() => {
                                    if (
                                        confirm(
                                            'Discard unsent edits in this tab and follow the shared branch?'
                                        )
                                    )
                                        finish(file, target);
                                }}
                            >
                                Discard my edits
                            </Button>
                            {!large && (
                                <Button
                                    size="sm"
                                    disabled={saving || stale || result === file.text}
                                    onClick={save}
                                >
                                    {deleted ? 'Restore as shared draft' : 'Save shared draft'}
                                </Button>
                            )}
                        </>
                    )}
                </div>
            </dialog>
        </>
    );
}
