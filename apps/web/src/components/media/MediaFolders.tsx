import {
    ArrowElbowDownRightIcon,
    CaretDownIcon,
    DotsThreeIcon,
    FileIcon,
    FolderIcon,
    FolderOpenIcon,
    PencilSimpleIcon,
    PlusIcon,
    StackIcon,
    TrashIcon
} from '@phosphor-icons/react';
import {
    canMoveFolder,
    cleanFolderPath,
    folderName,
    folderParent,
    inFolder,
    isFolderPath,
    joinFolder,
    moveFolderPath,
    removeFolderPath
} from '@repo/db/media-folders';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { PickOrCreate, type PickOption } from '@repo/ui/components/pick-or-create';
import { Popover, PopoverContent, PopoverTrigger } from '@repo/ui/components/popover';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useId, useMemo, useRef, useState, type DragEvent, type ReactNode, type Ref } from 'react';
import { toast } from 'sonner';

import {
    $createMediaFolder,
    $moveMediaFolder,
    $moveMediaToFolder,
    $removeMediaFolder
} from '~/server/mediaFolders.fns';
import { mediaFoldersQueryOptions } from '~/server/mediaFolders.queries';

/** Drag type for media items dropped on a folder: a JSON array of upload ids. */
export const MEDIA_ITEMS_DRAG = 'application/x-vizzy-media';

/** Start dragging these uploads (the selection, or the one item) towards a folder. */
export function dragMediaItems(e: DragEvent, ids: string[]) {
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData(MEDIA_ITEMS_DRAG, JSON.stringify(ids));
}

const label = (path: string) => (path ? path.replaceAll('/', ' / ') : 'Unfiled');

/**
 * Folders of one library (a project id, or PUBLIC_ASSET_PROJECT_ID for shared media) and what
 * changes them. `assets` is the query key of the library's uploads, refreshed after a change.
 */
export function useMediaFolders(library: string, assets: QueryKey) {
    const client = useQueryClient();
    const { data: folders = [] } = useQuery(mediaFoldersQueryOptions(library));
    const refresh = () =>
        Promise.all([
            client.invalidateQueries({ queryKey: mediaFoldersQueryOptions(library).queryKey }),
            client.invalidateQueries({ queryKey: assets })
        ]);
    const failed = (e: Error) => toast.error(e.message);
    const create = useMutation({
        mutationFn: (path: string) => $createMediaFolder({ data: { library, path } }),
        onSuccess: refresh,
        onError: failed
    });
    const move = useMutation({
        mutationFn: (data: { from: string; to: string }) =>
            $moveMediaFolder({ data: { library, ...data } }),
        onSuccess: refresh,
        onError: failed
    });
    const remove = useMutation({
        mutationFn: (path: string) => $removeMediaFolder({ data: { library, path } }),
        onSuccess: refresh,
        onError: failed
    });
    const moveItems = useMutation({
        mutationFn: (data: { ids: string[]; folder: string }) =>
            $moveMediaToFolder({ data: { library, ...data } }),
        onSuccess: async (_, { ids, folder }) => {
            await refresh();
            toast.success(
                (ids.length === 1 ? '1 file' : ids.length + ' files') + ' moved to ' + label(folder)
            );
        },
        onError: failed
    });
    return { folders, create, move, remove, moveItems };
}

export type MediaFolders = ReturnType<typeof useMediaFolders>;

function InsideSelect({
    id,
    folders,
    value,
    onChange,
    disabled
}: {
    id: string;
    folders: string[];
    value: string;
    onChange: (path: string) => void;
    disabled?: boolean;
}) {
    const items = [
        { value: '', label: 'Top level' },
        ...folders.map((f) => ({ value: f, label: label(f) }))
    ];
    return (
        <Select
            items={items}
            value={value}
            onValueChange={(v) => onChange(String(v ?? ''))}
            disabled={disabled}
        >
            <SelectTrigger id={id} className="w-full">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                        {item.label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

type Editing =
    | { kind: 'new' }
    | { kind: 'rename'; path: string }
    | { kind: 'move'; path: string }
    | { kind: 'remove'; path: string };

/**
 * The folder list (prototype `VK.mediaFolderList`): All, Unfiled and each folder with its count.
 * With `manage`: New folder, and per folder Rename, Move and Remove; dropping dragged media on a
 * folder moves it there. `current` is the shown folder: `null` for all, `''` for Unfiled.
 */
export function FolderList({
    manager,
    current,
    onChange,
    count,
    manage,
    allLabel = 'All media',
    className
}: {
    manager: MediaFolders;
    current: string | null;
    onChange: (folder: string | null) => void;
    count?: (folder: string | null) => number;
    manage: boolean;
    allLabel?: string;
    className?: string;
}) {
    const { folders } = manager;
    const [editing, setEditing] = useState<Editing | null>(null);
    const [over, setOver] = useState<string | null>(null);

    const drop = (folder: string) => ({
        onDragOver: (e: DragEvent) => {
            if (!manage || !e.dataTransfer.types.includes(MEDIA_ITEMS_DRAG)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setOver(folder);
        },
        onDragLeave: (e: DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
        },
        onDrop: (e: DragEvent) => {
            setOver(null);
            const raw = e.dataTransfer.getData(MEDIA_ITEMS_DRAG);
            if (!manage || !raw) return;
            e.preventDefault();
            const ids = JSON.parse(raw) as string[];
            if (ids.length) manager.moveItems.mutate({ ids, folder });
        }
    });

    const row = (value: string | null, text: string, depth: number, icon: ReactNode) => (
        <li
            key={value ?? '*'}
            className={cn(
                'group flex items-center rounded-ctl hover:bg-hover',
                current === value && 'bg-hover',
                over !== null && over === value && 'bg-accent-bg outline-2 outline-accent'
            )}
            {...(value === null ? {} : drop(value))}
        >
            <button
                type="button"
                aria-current={current === value || undefined}
                onClick={() => onChange(value)}
                style={{ paddingLeft: 12 + depth * 16 }}
                className="flex h-control min-w-0 flex-1 items-center gap-2 rounded-ctl pr-2 text-left text-text-2 outline-accent group-hover:text-text focus-visible:outline-2 aria-current:font-medium aria-current:text-text touch-only:h-touch"
            >
                {icon}
                <span className="min-w-0 flex-1 truncate">{text}</span>
                {count ? <span className="text-text-3 tabular-nums">{count(value)}</span> : null}
            </button>
            {manage && value ? (
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={'Actions for folder ' + label(value)}
                                className="shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100 touch-only:opacity-100"
                            />
                        }
                    >
                        <DotsThreeIcon weight="bold" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuItem
                            onClick={() => setEditing({ kind: 'rename', path: value })}
                        >
                            <PencilSimpleIcon aria-hidden /> Rename…
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setEditing({ kind: 'move', path: value })}>
                            <ArrowElbowDownRightIcon aria-hidden /> Move…
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setEditing({ kind: 'remove', path: value })}
                        >
                            <TrashIcon aria-hidden /> Remove folder…
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            ) : null}
        </li>
    );

    const follow = (from: string, to: string | null) => {
        if (current && inFolder(current, from))
            onChange(
                to === null ? removeFolderPath(current, from) : moveFolderPath(current, from, to)
            );
    };

    return (
        <div className={cn('flex flex-col gap-2', className)}>
            <ul className="flex flex-col gap-0.5">
                {row(null, allLabel, 0, <StackIcon className="size-4 shrink-0" aria-hidden />)}
                {row('', 'Unfiled', 0, <FileIcon className="size-4 shrink-0" aria-hidden />)}
                {folders.map((f) =>
                    row(
                        f,
                        folderName(f),
                        f.split('/').length - 1,
                        current === f ? (
                            <FolderOpenIcon className="size-4 shrink-0" aria-hidden />
                        ) : (
                            <FolderIcon className="size-4 shrink-0" aria-hidden />
                        )
                    )
                )}
            </ul>
            {manage ? (
                <Button
                    variant="ghost"
                    className="justify-start text-text-2"
                    onClick={() => setEditing({ kind: 'new' })}
                >
                    <PlusIcon aria-hidden /> New folder
                </Button>
            ) : null}
            <FolderDialogs
                manager={manager}
                editing={editing}
                close={() => setEditing(null)}
                onCreated={(path) => onChange(path)}
                onMoved={follow}
            />
        </div>
    );
}

/** New folder, Rename, Move and Remove for one folder list. */
function FolderDialogs({
    manager,
    editing,
    close,
    onCreated,
    onMoved
}: {
    manager: MediaFolders;
    editing: Editing | null;
    close: () => void;
    onCreated: (path: string) => void;
    onMoved: (from: string, to: string | null) => void;
}) {
    const { folders } = manager;
    const id = useId();
    const nameField = useRef<HTMLInputElement>(null);
    const [name, setName] = useState('');
    const [inside, setInside] = useState('');
    const [opened, setOpened] = useState<Editing | null>(null);
    if (editing !== opened) {
        setOpened(editing);
        setName(editing && editing.kind === 'rename' ? folderName(editing.path) : '');
        setInside(editing && editing.kind === 'move' ? folderParent(editing.path) : '');
    }

    const path = (() => {
        if (!editing || editing.kind === 'remove') return '';
        if (editing.kind === 'new') return joinFolder(inside, cleanFolderPath(name));
        if (editing.kind === 'rename')
            return joinFolder(folderParent(editing.path), cleanFolderPath(name));
        return joinFolder(inside, folderName(editing.path));
    })();
    const taken =
        !!path &&
        folders.includes(path) &&
        !((editing?.kind === 'rename' || editing?.kind === 'move') && path === editing.path);
    const nameError =
        editing?.kind === 'move'
            ? null
            : name.includes('/')
              ? 'Use a name without /. Choose Inside to put it in another folder.'
              : null;
    const error = taken ? 'There is already a folder ' + label(path) + '.' : nameError;
    const pending = manager.create.isPending || manager.move.isPending || manager.remove.isPending;
    const unchanged =
        (editing?.kind === 'rename' || editing?.kind === 'move') && path === editing.path;
    const ready = !!path && isFolderPath(path) && !error && !unchanged;

    const submit = () => {
        if (!editing || !ready) return;
        if (editing.kind === 'new')
            manager.create.mutate(path, {
                onSuccess: () => {
                    toast.success('Folder ' + label(path) + ' created');
                    onCreated(path);
                    close();
                }
            });
        else if (editing.kind === 'rename' || editing.kind === 'move')
            manager.move.mutate(
                { from: editing.path, to: path },
                {
                    onSuccess: () => {
                        toast.success(
                            (editing.kind === 'rename' ? 'Renamed to ' : 'Moved to ') + label(path)
                        );
                        onMoved(editing.path, path);
                        close();
                    }
                }
            );
    };

    const places = useMemo(
        () =>
            editing?.kind === 'move'
                ? folders.filter(
                      (f) =>
                          f === folderParent(editing.path) ||
                          canMoveFolder(editing.path, joinFolder(f, folderName(editing.path)))
                  )
                : folders,
        [editing, folders]
    );

    if (editing?.kind === 'remove') {
        const parent = folderParent(editing.path);
        return (
            <ConfirmDialog
                open
                onOpenChange={(open) => !open && !pending && close()}
                title={'Remove folder ' + folderName(editing.path) + '?'}
                description={
                    'Its files and folders move to ' + label(parent) + '. No file is deleted.'
                }
                confirmLabel="Remove folder"
                pendingLabel="Removing…"
                pending={pending}
                danger
                onConfirm={() =>
                    manager.remove.mutate(editing.path, {
                        onSuccess: () => {
                            toast.success('Folder ' + folderName(editing.path) + ' removed');
                            onMoved(editing.path, null);
                            close();
                        }
                    })
                }
            />
        );
    }

    return (
        <Dialog open={!!editing} onOpenChange={(open) => !open && !pending && close()}>
            <DialogContent size="sm" initialFocus={nameField}>
                <DialogHeader>
                    <DialogTitle>
                        {editing?.kind === 'new'
                            ? 'New folder'
                            : editing?.kind === 'rename'
                              ? 'Rename folder'
                              : 'Move folder'}
                    </DialogTitle>
                </DialogHeader>
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        submit();
                    }}
                >
                    <DialogBody className="flex flex-col gap-4">
                        {editing?.kind === 'move' ? (
                            <>
                                <p className="break-all text-text-2">{label(editing.path)}</p>
                                <Field id={id + '-inside'} label="Inside" error={error}>
                                    <InsideSelect
                                        id={id + '-inside'}
                                        folders={places}
                                        value={inside}
                                        onChange={setInside}
                                        disabled={pending}
                                    />
                                </Field>
                            </>
                        ) : (
                            <>
                                <Field id={id + '-name'} label="Name" error={error}>
                                    <Input
                                        ref={nameField}
                                        id={id + '-name'}
                                        value={name}
                                        onChange={(e) => setName(e.target.value)}
                                        maxLength={120}

                                        autoComplete="off"
                                        disabled={pending}
                                        aria-invalid={!!error}
                                    />
                                </Field>
                                {editing?.kind === 'new' ? (
                                    <Field id={id + '-inside'} label="Inside">
                                        <InsideSelect
                                            id={id + '-inside'}
                                            folders={folders}
                                            value={inside}
                                            onChange={setInside}
                                            disabled={pending}
                                        />
                                    </Field>
                                ) : null}
                            </>
                        )}
                    </DialogBody>
                    <DialogFooter>
                        <Button type="button" variant="outline" disabled={pending} onClick={close}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={pending || !ready}>
                            {editing?.kind === 'new'
                                ? 'Create'
                                : editing?.kind === 'rename'
                                  ? 'Rename'
                                  : 'Move'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

/** Folder rows for `PickOrCreate`: Unfiled first, then each folder indented under its parent. */
function folderOptions(folders: string[], current?: string): PickOption[] {
    return ['', ...folders].map((f) => ({
        value: f,
        label: f ? folderName(f) : 'Unfiled',
        keywords: label(f),
        depth: f ? f.split('/').length - 1 : 0,
        icon: f ? (
            <FolderIcon className="size-4 shrink-0" aria-hidden />
        ) : (
            <FileIcon className="size-4 shrink-0" aria-hidden />
        ),
        hint: current === f ? 'Here now' : undefined
    }));
}

/**
 * Find a folder or make one in place (decision 82): typing a new name offers *Create ‘name’*
 * with a quiet Inside choice, top level by default. `onPick` gets the chosen or new folder's
 * path; making the folder is up to the caller.
 */
function FolderPick({
    folders,
    current,
    onPick,
    disabled,
    inputRef
}: {
    folders: string[];
    current?: string;
    onPick: (path: string, created: boolean) => void;
    disabled?: boolean;
    inputRef?: Ref<HTMLInputElement>;
}) {
    const id = useId();
    const [inside, setInside] = useState('');
    return (
        <PickOrCreate
            label="Find or name a folder"
            inputRef={inputRef}
            options={folderOptions(folders, current)}
            disabled={disabled}
            onPick={(path) => onPick(path, false)}
            canCreate={(name) => {
                const path = joinFolder(inside, cleanFolderPath(name));
                return !name.includes('/') && isFolderPath(path) && !folders.includes(path);
            }}
            onCreate={(name) => onPick(joinFolder(inside, cleanFolderPath(name)), true)}
            createExtra={
                folders.length ? (
                    <Field id={id + '-inside'} label="Inside">
                        <InsideSelect
                            id={id + '-inside'}
                            folders={folders}
                            value={inside}
                            onChange={setInside}
                            disabled={disabled}
                        />
                    </Field>
                ) : null
            }
        />
    );
}

/** Move to folder for one file or a selection: picking or creating a folder moves at once. */
export function MoveToFolderDialog({
    manager,
    ids,
    title,
    current,
    onClose
}: {
    manager: MediaFolders;
    ids: string[] | null;
    title: string;
    current?: string;
    onClose: () => void;
}) {
    const findField = useRef<HTMLInputElement>(null);
    const { folders, moveItems } = manager;
    return (
        <Dialog open={!!ids} onOpenChange={(open) => !open && !moveItems.isPending && onClose()}>
            <DialogContent size="sm" initialFocus={findField}>
                <DialogHeader>
                    <DialogTitle>Move to folder</DialogTitle>
                </DialogHeader>
                <DialogBody className="flex flex-col gap-3">
                    <p className="break-all text-text-2">{title}</p>
                    {ids ? (
                        <FolderPick
                            key={ids.join()}
                            inputRef={findField}
                            folders={folders}
                            current={current}
                            disabled={moveItems.isPending}
                            onPick={(folder) =>
                                moveItems.mutate({ ids, folder }, { onSuccess: onClose })
                            }
                        />
                    ) : null}
                </DialogBody>
                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={moveItems.isPending}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

/** The upload sheet's Folder choice: Unfiled, a folder of the library, or a new one. */
export function UploadFolderField({
    manager,
    value,
    onChange
}: {
    manager: MediaFolders;
    value: string;
    onChange: (folder: string) => void;
}) {
    const id = useId();
    const find = useRef<HTMLInputElement>(null);
    const [open, setOpen] = useState(false);
    const choose = (path: string, created: boolean) => {
        if (!created) {
            onChange(path);
            setOpen(false);
            return;
        }
        manager.create.mutate(path, {
            onSuccess: () => {
                onChange(path);
                setOpen(false);
            }
        });
    };
    return (
        <Field id={id} label="Folder">
            <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger
                    render={
                        <Button
                            id={id}
                            variant="outline"
                            className="w-full justify-start font-normal"
                        />
                    }
                >
                    {value ? (
                        <FolderIcon className="size-4 shrink-0" aria-hidden />
                    ) : (
                        <FileIcon className="size-4 shrink-0" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate text-left">{label(value)}</span>
                    <CaretDownIcon aria-hidden />
                </PopoverTrigger>
                <PopoverContent
                    align="start"
                    className="w-(--anchor-width) min-w-72 border border-line-2"
                    initialFocus={find}
                >
                    <FolderPick
                        inputRef={find}
                        folders={manager.folders}
                        current={value}
                        disabled={manager.create.isPending}
                        onPick={choose}
                    />
                </PopoverContent>
            </Popover>
        </Field>
    );
}

/** A folder's name for messages: its path with spaced slashes, or Unfiled. */
export { label as folderLabel };
