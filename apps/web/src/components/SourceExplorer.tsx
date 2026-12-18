import {
    CaretDownIcon,
    CaretRightIcon,
    CheckIcon,
    FileCodeIcon,
    FileIcon,
    FilePlusIcon,
    FolderIcon,
    FolderOpenIcon,
    MagnifyingGlassIcon,
    ArrowsInLineVerticalIcon,
    XIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useState, useRef, useEffect, type KeyboardEvent } from 'react';

import type { Collaborator } from '~/lib/studioLink';
import { kinds, scaffold, type Kind } from '~/lib/workspace';
import type { Tree } from '~/lib/workspaceClient';
import { validWorkspacePath } from '~/lib/workspacePath';

import { People } from './StudioLive';

const labels = {
    element: 'Element',
    slide: 'Slide',
    application: 'Project screen',
    controller: 'Controller',
    service: 'Persistent service',
    backend: 'Backend',
    function: 'Function',
    task: 'Task',
    file: 'Blank file'
};
type Creation = {
    tree: Tree;
    blocked: boolean;
    create: (file: { path: string; text: string }) => Promise<void>;
};
export function NewSource({
    tree,
    blocked,
    create,
    folder = '',
    kind: initialKind = 'file',
    cancel
}: Creation & { folder?: string; kind?: Kind | 'file'; cancel: () => void }) {
    const [kind, setKind] = useState<Kind | 'file'>(initialKind);
    const [value, setValue] = useState('');
    const [error, report] = useState('');
    const input = useRef<HTMLInputElement>(null);
    const fixed = ['application', 'controller', 'backend'].includes(kind);
    const filename = kind === 'file' ? value.trim() : fixed ? 'Project' : value.trim();
    const example = kind === 'file' ? 'utils.ts' : scaffold(kind, fixed ? 'Project' : 'Name').path;
    useEffect(() => {
        input.current?.focus();
    }, [kind]);
    async function submit() {
        if (blocked) return;
        try {
            const file =
                kind === 'file' ? { path: folder + filename, text: '' } : scaffold(kind, filename);
            if (!filename || !validWorkspacePath(file.path))
                throw Error(
                    'Use a relative path with letters, numbers, dots, dashes or underscores.'
                );
            if (tree.files.some((f) => f.path.toLowerCase() === file.path.toLowerCase()))
                throw Error('This file already exists.');
            await create(file);
            cancel();
        } catch (e) {
            report((e as Error).message);
            input.current?.focus();
        }
    }
    return (
        <form
            aria-label="New file"
            className="space-y-1.5 border-b bg-background p-2 text-xs"
            onSubmit={(e) => {
                e.preventDefault();
                void submit();
            }}
            onKeyDown={(e) => {
                if (e.key === 'Escape' && !blocked) {
                    e.preventDefault();
                    cancel();
                }
            }}
        >
            {!folder && (
                <select
                    className="w-full rounded border bg-background p-1"
                    aria-label="File type"
                    value={kind}
                    disabled={blocked}
                    onChange={(e) => {
                        setKind(e.target.value as typeof kind);
                        report('');
                    }}
                >
                    {(['file', ...kinds] as const).map((k) => (
                        <option key={k} value={k}>
                            {labels[k]}
                        </option>
                    ))}
                </select>
            )}
            {folder && <div className="font-mono break-all text-muted-foreground">{folder}</div>}
            <div className="flex items-center gap-1">
                {fixed ? (
                    <code className="min-w-0 flex-1 break-all">{example}</code>
                ) : (
                    <input
                        ref={input}
                        className="min-w-0 flex-1 rounded border bg-background px-1.5 py-1 font-mono focus:outline-primary"
                        aria-label={kind === 'file' ? 'File path' : 'Entry name'}
                        placeholder={kind === 'file' ? 'name.ts or dir/name.ts' : 'Entry name'}
                        autoComplete="off"
                        spellCheck={false}
                        value={value}
                        onChange={(e) => {
                            setValue(e.target.value);
                            report('');
                        }}
                    />
                )}
                <Button
                    size="icon-xs"
                    variant="ghost"
                    type="submit"
                    title="Create file (Enter)"
                    aria-label="Create file"
                    disabled={blocked || !filename}
                >
                    <CheckIcon />
                </Button>
                <Button
                    size="icon-xs"
                    variant="ghost"
                    type="button"
                    title="Cancel (Esc)"
                    aria-label="Cancel new file"
                    disabled={blocked}
                    onClick={cancel}
                >
                    <XIcon />
                </Button>
            </div>
            {!fixed && kind !== 'file' && (
                <code className="block break-all text-muted-foreground">
                    {example.replace('Name', () => filename || 'Name')}
                </code>
            )}
            {error && (
                <p role="alert" className="break-words text-destructive">
                    {error}
                </p>
            )}
        </form>
    );
}

type Folder = { folders: Map<string, Folder>; files: Tree['files'] };
function directory(): Folder {
    return { folders: new Map(), files: [] };
}
function hierarchy(files: Tree['files'], filter: string) {
    const root = directory();
    for (const file of files) {
        if (!file.path.toLowerCase().includes(filter)) continue;
        let parent = root;
        for (const part of file.path.split('/').slice(0, -1)) {
            if (!parent.folders.has(part)) parent.folders.set(part, directory());
            parent = parent.folders.get(part)!;
        }
        parent.files.push(file);
    }
    return root;
}

export function SourceExplorer({
    tree,
    blocked,
    create,
    path,
    open,
    people,
    start: startKind
}: Creation & {
    path: string;
    open: (path: string) => void;
    people: Collaborator[];
    /** Opens with the new-file form at the top, set to this kind. */
    start?: Kind;
}) {
    const [folded, fold] = useState<string[]>([]);
    const [query, search] = useState('');
    const [adding, add] = useState<string | undefined>(startKind && '');
    const filter = query.trim().toLowerCase();
    const root = hierarchy(tree.files, filter);
    const list = useRef<HTMLDivElement>(null);
    const start = useRef<HTMLButtonElement>(null);
    const entries = new Map(tree.entries.map((e) => [e.path, e]));
    function begin(folder: string) {
        search('');
        fold((old) => old.filter((f) => !folder.startsWith(f)));
        add(folder);
    }
    useEffect(() => {
        list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    }, [path]);
    useEffect(() => {
        if (adding !== undefined)
            list.current?.querySelector('form')?.scrollIntoView({ block: 'nearest' });
    }, [adding]);
    function toggle(folder: string) {
        fold((old) => (old.includes(folder) ? old.filter((f) => f !== folder) : [...old, folder]));
    }
    function navigate(event: KeyboardEvent<HTMLButtonElement>, parent: string) {
        const buttons = Array.from(
            list.current!.querySelectorAll<HTMLButtonElement>('button[data-node]:enabled')
        );
        const index = buttons.indexOf(event.currentTarget);
        const expanded = event.currentTarget.getAttribute('aria-expanded');
        const key = event.key;
        if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key))
            return;
        event.preventDefault();
        if (key === 'ArrowLeft') {
            if (expanded === 'true') event.currentTarget.click();
            else buttons.find((b) => b.dataset.node === parent)?.focus();
        } else if (key === 'ArrowRight') {
            if (expanded === 'false') event.currentTarget.click();
            else if (expanded === 'true') buttons[index + 1]?.focus();
        } else
            buttons[
                key === 'Home'
                    ? 0
                    : key === 'End'
                      ? buttons.length - 1
                      : index + (key === 'ArrowUp' ? -1 : 1)
            ]?.focus();
    }
    function rows(node: Folder, prefix = '', depth = 0) {
        const paddingLeft = Math.min(depth, 6) * 13 + 6;
        return (
            <>
                {adding === prefix && (
                    <NewSource
                        key={prefix}
                        tree={tree}
                        blocked={blocked}
                        folder={prefix}
                        kind={prefix ? 'file' : startKind}
                        create={async (file) => {
                            await create(file);
                            fold((old) => old.filter((folder) => !file.path.startsWith(folder)));
                        }}
                        cancel={() => {
                            add(undefined);
                            start.current?.focus();
                        }}
                    />
                )}
                {[...node.folders]
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([part, child]) => {
                        const folder = prefix + part + '/';
                        const expanded = !!filter || !folded.includes(folder);
                        return (
                            <div key={folder}>
                                <div className="group flex items-center rounded hover:bg-muted">
                                    <button
                                        data-node={folder}
                                        aria-expanded={expanded}
                                        title={folder}
                                        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
                                        style={{ paddingLeft }}
                                        onKeyDown={(e) => navigate(e, prefix)}
                                        disabled={!!filter || adding?.startsWith(folder)}
                                        onClick={() => toggle(folder)}
                                    >
                                        {expanded ? <CaretDownIcon /> : <CaretRightIcon />}
                                        {expanded ? (
                                            <FolderOpenIcon
                                                size={16}
                                                className="shrink-0 text-amber-600 dark:text-amber-400"
                                            />
                                        ) : (
                                            <FolderIcon
                                                size={16}
                                                className="shrink-0 text-amber-600 dark:text-amber-400"
                                            />
                                        )}
                                        <span className="truncate">{part}</span>
                                    </button>
                                    <Button
                                        size="icon-xs"
                                        variant="ghost"
                                        disabled={blocked || adding !== undefined}
                                        className="size-7 text-muted-foreground group-hover:text-foreground focus-visible:text-foreground [&_svg]:size-4"
                                        aria-label={'New file in ' + folder}
                                        title={'New file in ' + folder}
                                        onClick={() => begin(folder)}
                                    >
                                        <FilePlusIcon weight="bold" />
                                    </Button>
                                </div>
                                {expanded && rows(child, folder, depth + 1)}
                            </div>
                        );
                    })}
                {node.files
                    .sort((a, b) => a.path.localeCompare(b.path))
                    .map((file) => {
                        const entry = entries.get(file.path);
                        const large = file.size > 256000;
                        const users = people.filter((p) => p.path === file.path);
                        return (
                            <button
                                key={file.path}
                                data-node={file.path}
                                onKeyDown={(e) => navigate(e, prefix)}
                                type="button"
                                aria-pressed={file.path === path}
                                disabled={blocked || large || adding !== undefined}
                                onClick={() => {
                                    if (file.path !== path) open(file.path);
                                }}
                                title={
                                    file.path +
                                    (large
                                        ? ' (update through Git)'
                                        : entry
                                          ? ' - ' + labels[entry.kind] + ' ' + entry.name
                                          : '')
                                }
                                style={{ paddingLeft: paddingLeft + 18 }}
                                className="flex w-full items-center gap-1.5 rounded py-1 pr-1 text-left hover:bg-muted disabled:opacity-60 aria-pressed:bg-primary/10 aria-pressed:font-medium"
                            >
                                {/\.[jt]sx?$/.test(file.path) ? (
                                    <FileCodeIcon
                                        size={16}
                                        className="shrink-0 text-sky-600 dark:text-sky-400"
                                    />
                                ) : (
                                    <FileIcon
                                        size={16}
                                        className="shrink-0 text-muted-foreground"
                                    />
                                )}
                                <span className="min-w-0 flex-1 truncate">
                                    {file.path.slice(prefix.length)}
                                </span>
                                {large ? (
                                    <small>Git only</small>
                                ) : users.length ? (
                                    <People list={users.slice(0, 1)} />
                                ) : entry ? (
                                    <small className="truncate text-muted-foreground">
                                        {labels[entry.kind]}
                                    </small>
                                ) : null}
                            </button>
                        );
                    })}
            </>
        );
    }
    return (
        <>
            <div className="flex items-center gap-1 px-2 pt-1.5">
                <strong className="mr-auto pl-1 text-xs tracking-wide uppercase">Explorer</strong>
                <Button
                    ref={start}
                    variant="ghost"
                    size="sm"
                    title="New file"
                    disabled={blocked || adding !== undefined}
                    onClick={() => begin('')}
                >
                    <FilePlusIcon />
                    New file
                </Button>
                <Button
                    variant="ghost"
                    size="icon-xs"
                    disabled={!!filter || adding !== undefined}
                    title="Collapse folders"
                    aria-label="Collapse folders"
                    onClick={() => fold([...root.folders.keys()].map((name) => name + '/'))}
                >
                    <ArrowsInLineVerticalIcon />
                </Button>
            </div>
            <label className="mx-2 my-1.5 flex items-center gap-1.5 rounded border bg-background px-2 focus-within:ring-1 focus-within:ring-ring">
                <MagnifyingGlassIcon className="shrink-0 text-muted-foreground" />
                <input
                    aria-label="Filter files"
                    placeholder="Filter files"
                    type="search"
                    disabled={adding !== undefined}
                    value={query}
                    onChange={(e) => search(e.target.value)}
                    className="min-w-0 flex-1 py-1 text-xs outline-none"
                    onKeyDown={(e) => {
                        if (e.key === 'Enter')
                            list.current
                                ?.querySelector<HTMLButtonElement>('button[aria-pressed]:enabled')
                                ?.click();
                    }}
                />
            </label>
            <div ref={list} className="min-h-0 flex-1 overflow-auto px-1 pb-2 text-sm">
                {rows(root)}
                {filter && !root.files.length && !root.folders.size && (
                    <p className="p-2 text-muted-foreground">No matching files</p>
                )}
            </div>
        </>
    );
}
