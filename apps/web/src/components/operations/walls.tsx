import {
    ArrowClockwiseIcon,
    DotsThreeIcon,
    MonitorIcon,
    PencilSimpleIcon,
    TrashIcon,
    WarningCircleIcon,
    XIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { Status } from '@repo/ui/components/status';
import { Switch } from '@repo/ui/components/switch';
import type { WallGeometry } from '@repo/ui/components/wall-glyph';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useHydrated, useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { toast } from 'sonner';

import {
    $adminCreateWall,
    $adminDeleteWall,
    $adminUnbindWall,
    $adminUpdateWallAllowLivePreview,
    $adminUpdateWall
} from '~/server/admin.fns';

type Layout = { columns: number; rows: number; screenWidth: number; screenHeight: number };
export type WallSummary = {
    wallId: string;
    name?: string | null;
    site?: string | null;
    notes?: string | null;
    allowLivePreview?: boolean | null;
    boundProjectId?: string | null;
    boundSource?: 'live' | 'gallery' | 'signage' | null;
    layoutTemplate?: Layout | null;
    observedLayout?: { columns: number; rows: number; connectedNodes: number } | null;
};

const DEFAULT_SCREEN = { screenWidth: 1920, screenHeight: 1080 };

/** The wall's drawn shape: its layout template, else the grid its screens report. */
export function wallGeometry(wall: WallSummary): WallGeometry | null {
    if (wall.layoutTemplate) return wall.layoutTemplate;
    if (wall.observedLayout) return { ...wall.observedLayout, ...DEFAULT_SCREEN };
    return null;
}

export function wallName(wall: { name?: string | null; wallId: string }) {
    return wall.name || wall.wallId;
}

/** What a wall shows, in words: who put it there. */
export function wallMode(wall: { boundProjectId?: string | null; boundSource?: string | null }) {
    if (!wall.boundProjectId) return 'Showing nothing';
    if (wall.boundSource === 'signage') return 'Signage loop';
    if (wall.boundSource === 'gallery') return 'Presenting from the Gallery';
    if (wall.boundSource === 'live') return 'Live draft from Studio';
    return 'Presenting';
}

/** What a wall shows could not be read: say so, with Retry, instead of loading forever. */
export function ShowingError({ retry, retrying }: { retry: () => unknown; retrying: boolean }) {
    return (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Status tone="err" icon={WarningCircleIcon}>
                Could not load
            </Status>
            <Button variant="outline" size="sm" disabled={retrying} onClick={() => void retry()}>
                <ArrowClockwiseIcon className={retrying ? 'animate-spin' : undefined} />
                Retry
            </Button>
        </span>
    );
}

function invalidateWalls(queryClient: ReturnType<typeof useQueryClient>) {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'walls'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'devices'] });
    void queryClient.invalidateQueries({ queryKey: ['walls'] });
}

function LayoutFields({
    layout,
    change,
    prefix
}: {
    layout: Layout;
    change: (layout: Layout) => void;
    prefix: string;
}) {
    return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
                [
                    ['columns', 'Columns'],
                    ['rows', 'Rows'],
                    ['screenWidth', 'Screen width (px)'],
                    ['screenHeight', 'Screen height (px)']
                ] as const
            ).map(([key, label]) => (
                <Field key={key} id={`${prefix}-${key}`} label={label}>
                    <Input
                        id={`${prefix}-${key}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        className="font-mono"
                        value={layout[key]}
                        onChange={(event) =>
                            change({
                                ...layout,
                                [key]: Math.max(1, Number.parseInt(event.target.value, 10) || 1)
                            })
                        }
                    />
                </Field>
            ))}
        </div>
    );
}

/** A02/add-wall: address, name, room, drafts and, optionally, the screen layout. */
export function AddWallDialog({
    open,
    onOpenChange
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const id = useId();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const [slug, setSlug] = useState('');
    const [name, setName] = useState('');
    const [site, setSite] = useState('');
    const [drafts, setDrafts] = useState(false);
    const [withLayout, setWithLayout] = useState(false);
    const [layout, setLayout] = useState<Layout>({ columns: 4, rows: 2, ...DEFAULT_SCREEN });
    const create = useMutation({
        mutationFn: async () => {
            const wallId = slug.trim();
            await $adminCreateWall({
                data: {
                    wallId,
                    name: name.trim() || null,
                    site,
                    allowLivePreview: drafts,
                    layout: withLayout ? layout : null
                }
            });
            return wallId;
        },
        onSuccess: (wallId) => {
            invalidateWalls(queryClient);
            toast.success(`${name.trim() || wallId} added`);
            onOpenChange(false);
            setSlug('');
            setName('');
            setSite('');
            setDrafts(false);
            setWithLayout(false);
            void navigate({ to: '/admin/walls/$wallId', params: { wallId } });
        },
        onError: (e: Error) => toast.error(e.message || 'Could not add the wall')
    });
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="md">
                <DialogHeader>
                    <DialogTitle>Add wall</DialogTitle>
                </DialogHeader>
                <form
                    className="contents"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (slug.trim()) create.mutate();
                    }}
                >
                    <DialogBody>
                        <DialogDescription>
                            Screens join a wall by its address. Enrol them from the wall page once
                            it exists.
                        </DialogDescription>
                        <Field
                            id={`${id}-slug`}
                            label="Address"
                            help="The wall's slug in screen links. It cannot change later."
                        >
                            <Input
                                id={`${id}-slug`}
                                className="font-mono"
                                autoComplete="off"
                                spellCheck={false}
                                value={slug}
                                onChange={(e) => setSlug(e.target.value)}
                                required
                            />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field id={`${id}-name`} label="Name" optional>
                                <Input
                                    id={`${id}-name`}
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                />
                            </Field>
                            <Field id={`${id}-site`} label="Room" optional>
                                <Input
                                    id={`${id}-site`}
                                    value={site}
                                    onChange={(e) => setSite(e.target.value)}
                                />
                            </Field>
                        </div>
                        <label className="flex items-center justify-between gap-4">
                            <span className="flex flex-col">
                                <span className="font-medium">Allow drafts</span>
                                <span className="text-text-2">
                                    Authors may show unpublished drafts on this wall.
                                </span>
                            </span>
                            <Switch checked={drafts} onCheckedChange={setDrafts} />
                        </label>
                        <label className="flex items-center justify-between gap-4">
                            <span className="flex flex-col">
                                <span className="font-medium">Set the screen layout</span>
                                <span className="text-text-2">
                                    Used when authors make a project for this wall.
                                </span>
                            </span>
                            <Switch checked={withLayout} onCheckedChange={setWithLayout} />
                        </label>
                        {withLayout ? (
                            <LayoutFields layout={layout} change={setLayout} prefix={id} />
                        ) : null}
                    </DialogBody>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={!slug.trim() || create.isPending}>
                            Add wall
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

/** A02/wall-setup and rename: name, room, notes and the stage layout template. */
export function WallSetupDialog({
    wall,
    open,
    onOpenChange
}: {
    wall: WallSummary;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const id = useId();
    const queryClient = useQueryClient();
    const [name, setName] = useState(wall.name ?? wall.wallId);
    const [site, setSite] = useState(wall.site ?? '');
    const [notes, setNotes] = useState(wall.notes ?? '');
    const [layout, setLayout] = useState<Layout>(
        wall.layoutTemplate
            ? {
                  columns: wall.layoutTemplate.columns,
                  rows: wall.layoutTemplate.rows,
                  screenWidth: wall.layoutTemplate.screenWidth,
                  screenHeight: wall.layoutTemplate.screenHeight
              }
            : {
                  columns: wall.observedLayout?.columns ?? 1,
                  rows: wall.observedLayout?.rows ?? 1,
                  ...DEFAULT_SCREEN
              }
    );
    // The template is written only when the person changed it: a rename keeps the wall as it is.
    const [layoutEdited, setLayoutEdited] = useState(false);
    const changeLayout = (next: Layout) => {
        setLayout(next);
        setLayoutEdited(true);
    };
    const save = useMutation({
        mutationFn: (template: Layout | null | undefined) =>
            $adminUpdateWall({
                data: { wallId: wall.wallId, name, site, notes, layout: template }
            }),
        onSuccess: (_, template) => {
            invalidateWalls(queryClient);
            toast.success(template === null ? 'Layout cleared' : 'Wall saved');
            onOpenChange(false);
        },
        onError: (e: Error) => toast.error(e.message || 'Could not save the wall')
    });
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="md">
                <DialogHeader>
                    <DialogTitle>Set up {wallName(wall)}</DialogTitle>
                </DialogHeader>
                <form
                    className="contents"
                    onSubmit={(event) => {
                        event.preventDefault();
                        save.mutate(layoutEdited ? layout : undefined);
                    }}
                >
                    <DialogBody>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field id={`${id}-name`} label="Name">
                                <Input
                                    id={`${id}-name`}
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                />
                            </Field>
                            <Field id={`${id}-site`} label="Room" optional>
                                <Input
                                    id={`${id}-site`}
                                    value={site}
                                    onChange={(e) => setSite(e.target.value)}
                                />
                            </Field>
                        </div>
                        <Field
                            id={`${id}-slug`}
                            label="Address"
                            help="Screens join by this address."
                        >
                            <Input
                                id={`${id}-slug`}
                                className="font-mono"
                                value={wall.wallId}
                                readOnly
                            />
                        </Field>
                        <Field id={`${id}-notes`} label="Notes" optional>
                            <Input
                                id={`${id}-notes`}
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                            />
                        </Field>
                        <section className="flex flex-col gap-3 border-t border-line pt-4">
                            <div>
                                <h3 className="font-semibold">Screen layout</h3>
                                <p className="text-text-2">
                                    Used when authors make a project for this wall. It does not
                                    change what the wall shows.
                                    {wall.observedLayout
                                        ? ` The connected screens report ${wall.observedLayout.columns} × ${wall.observedLayout.rows} from ${wall.observedLayout.connectedNodes} ${wall.observedLayout.connectedNodes === 1 ? 'screen' : 'screens'}.`
                                        : ''}
                                </p>
                            </div>
                            <LayoutFields layout={layout} change={changeLayout} prefix={id} />
                            <div className="flex flex-wrap gap-2">
                                {wall.observedLayout ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() =>
                                            changeLayout({
                                                ...layout,
                                                columns: wall.observedLayout!.columns,
                                                rows: wall.observedLayout!.rows
                                            })
                                        }
                                    >
                                        Use observed grid
                                    </Button>
                                ) : null}
                                {wall.layoutTemplate ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        disabled={save.isPending}
                                        onClick={() => save.mutate(null)}
                                    >
                                        Clear layout
                                    </Button>
                                ) : null}
                            </div>
                        </section>
                    </DialogBody>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={save.isPending}>
                            Save
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

/** The wall menu (A02/wall-menu): open, set up, drafts, clear what it shows, delete. */
export function WallMenu({ wall, open: showOpen = true }: { wall: WallSummary; open?: boolean }) {
    // A click on the server-rendered trigger would be lost before hydration; it opens once live.
    const hydrated = useHydrated();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const [dialog, setDialog] = useState<'setup' | 'clear' | 'delete' | null>(null);
    const name = wallName(wall);
    const signage = wall.boundSource === 'signage';
    const drafts = useMutation({
        mutationFn: (allowLivePreview: boolean) =>
            $adminUpdateWallAllowLivePreview({ data: { wallId: wall.wallId, allowLivePreview } }),
        onSuccess: (allowed) => {
            invalidateWalls(queryClient);
            toast.success(
                allowed ? `Drafts allowed on ${name}` : `Drafts no longer allowed on ${name}`
            );
        },
        onError: (e: Error) => toast.error(e.message || 'Could not change drafts')
    });
    const clear = useMutation({
        mutationFn: () => $adminUnbindWall({ data: { wallId: wall.wallId } }),
        onSuccess: () => {
            invalidateWalls(queryClient);
            toast.success(`${name} shows nothing now`);
            setDialog(null);
        },
        onError: (e: Error) => toast.error(e.message || 'Could not clear the wall')
    });
    const remove = useMutation({
        mutationFn: () => $adminDeleteWall({ data: { wallId: wall.wallId } }),
        onSuccess: () => {
            invalidateWalls(queryClient);
            toast.success(`${name} deleted`);
            setDialog(null);
            void navigate({ to: '/admin/walls' });
        },
        onError: (e: Error) => toast.error(e.message || 'Could not delete the wall')
    });
    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <Button
                            variant="ghost"
                            size="icon"
                            disabled={!hydrated}
                            aria-label={`Actions for ${name}`}
                        />
                    }
                >
                    <DotsThreeIcon weight="bold" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                    {showOpen ? (
                        <DropdownMenuItem
                            render={
                                <Link to="/admin/walls/$wallId" params={{ wallId: wall.wallId }} />
                            }
                        >
                            <MonitorIcon />
                            Open wall
                        </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onClick={() => setDialog('setup')}>
                        <PencilSimpleIcon />
                        Set up wall
                    </DropdownMenuItem>
                    <DropdownMenuCheckboxItem
                        checked={wall.allowLivePreview === true}
                        disabled={drafts.isPending}
                        onCheckedChange={(checked) => drafts.mutate(checked)}
                    >
                        Allow drafts
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        disabled={!wall.boundProjectId || signage}
                        onClick={() => setDialog('clear')}
                    >
                        <XIcon />
                        {signage ? 'Signage managed' : 'Clear what it shows'}
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onClick={() => setDialog('delete')}>
                        <TrashIcon />
                        Delete wall
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            {dialog === 'setup' ? (
                <WallSetupDialog wall={wall} open onOpenChange={() => setDialog(null)} />
            ) : null}
            <ConfirmDialog
                open={dialog === 'clear'}
                onOpenChange={(open) => !open && setDialog(null)}
                title={`Clear what ${name} shows?`}
                description="The wall goes dark until someone shows something on it again. The project is not changed."
                confirmLabel="Clear wall"
                pending={clear.isPending}
                onConfirm={() => clear.mutate()}
            />
            <ConfirmDialog
                open={dialog === 'delete'}
                onOpenChange={(open) => !open && setDialog(null)}
                title={`Delete ${name}?`}
                description="Its screens and controllers are unassigned and must be enrolled again on another wall. This cannot be undone."
                confirmLabel="Delete wall"
                danger
                typed={wall.wallId}
                pending={remove.isPending}
                onConfirm={() => remove.mutate()}
            />
        </>
    );
}

/** A short, distinguishable device id: start and end. */
export function shortId(id: string) {
    return id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-6)}` : id;
}

/** A count while some server of the cluster has not reported: at least this many (decision 95). */
export function PartialCount({ complete, children }: { complete: boolean; children: number }) {
    if (complete) return children;
    return <span title="A server has not reported, so there may be more">{children}+</span>;
}
