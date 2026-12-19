import {
    DotsThreeIcon,
    DownloadIcon,
    EyeIcon,
    FileIcon,
    FileTextIcon,
    FolderIcon,
    FolderOpenIcon,
    ImageIcon,
    ListIcon,
    RowsIcon,
    SquaresFourIcon,
    TextAaIcon,
    TrashIcon,
    ArrowClockwiseIcon,
    UploadSimpleIcon,
    VideoCameraIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import type { AssetDocument } from '@repo/db/documents';
import { inFolder } from '@repo/db/media-folders';
import { Button } from '@repo/ui/components/button';
import { Checkbox } from '@repo/ui/components/checkbox';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { DateDisplay } from '@repo/ui/components/date-display';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { EmptyState } from '@repo/ui/components/feedback';
import { PageHead } from '@repo/ui/components/page-head';
import { ProjectImage } from '@repo/ui/components/project-image';
import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { Skeleton } from '@repo/ui/components/skeleton';
import { Status } from '@repo/ui/components/status';
import { useLocalStorageValue } from '@repo/ui/hooks/use-localstorage-value';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, useHydrated } from '@tanstack/react-router';
import { useCallback, useMemo, useState, type DragEvent } from 'react';
import { toast } from 'sonner';

import { AssetPreviewPortal, downloadAsset, isVideoAsset } from '~/components/AssetPreviewOverlay';
import { FontPlaceholder } from '~/components/FontPlaceholder';
import {
    FolderList,
    MoveToFolderDialog,
    dragMediaItems,
    folderLabel,
    useMediaFolders
} from '~/components/media/MediaFolders';
import { mediaRow, useMediaSelection } from '~/components/media/mediaRows';
import { STUDIO_PAGE } from '~/components/StudioShell';
import { UploadDialog } from '~/components/UploadDialog';
import {
    assetProcessingLabel,
    isFontAsset,
    sortAssetsFontsLast,
    toLibraryAsset
} from '~/lib/mediaUtils';
import { mayRetryProcessing } from '~/lib/processingRetry';
import { canEditIn } from '~/lib/projectRole';
import { $retryAssetProcessing } from '~/server/operations.fns';
import { $deleteAsset } from '~/server/projects.fns';
import { projectAssetsQueryOptions, projectQueryOptions } from '~/server/projects.queries';

type Asset = Omit<AssetDocument, '_id' | '_version'>;

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/media')({
    loader: async ({ context, params }) => {
        void context.queryClient.ensureQueryData(projectAssetsQueryOptions(params.projectId));
        const project = await context.queryClient.ensureQueryData(
            projectQueryOptions(params.projectId)
        );
        return { projectName: project?.name ?? 'Project' };
    },
    component: MediaPage,
    head: ({ loaderData }) => ({
        meta: [{ title: `Media · ${loaderData?.projectName ?? 'Project'} · Vizzy Studio` }]
    })
});

type View = 'grid' | 'list' | 'compact';
type Kind = 'media' | 'font';
type Sort = 'date-desc' | 'date-asc' | 'name-asc' | 'name-desc' | 'size-desc' | 'size-asc';

const SORTS: { value: Sort; label: string }[] = [
    { value: 'date-desc', label: 'Newest first' },
    { value: 'date-asc', label: 'Oldest first' },
    { value: 'name-asc', label: 'Name, A to Z' },
    { value: 'name-desc', label: 'Name, Z to A' },
    { value: 'size-desc', label: 'Largest first' },
    { value: 'size-asc', label: 'Smallest first' }
];

function bytes(n: number) {
    if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
}

function typeOf(asset: { mimeType?: string | null; name: string }) {
    return asset.mimeType || (isFontAsset(asset) ? 'font/woff2' : 'application/octet-stream');
}

function KindIcon({ asset, className }: { asset: Asset; className?: string }) {
    const type = typeOf(asset);
    const props = { className, 'aria-hidden': true } as const;
    if (type.startsWith('image/')) return <ImageIcon {...props} />;
    if (type.startsWith('video/')) return <VideoCameraIcon {...props} />;
    if (type.startsWith('font/')) return <FileTextIcon {...props} />;
    return <FileIcon {...props} />;
}

function sorted(assets: Asset[], sort: Sort) {
    const [key, dir] = sort.split('-') as ['date' | 'name' | 'size', 'asc' | 'desc'];
    const value = (a: Asset) =>
        key === 'name' ? a.name.toLowerCase() : key === 'size' ? a.size : +new Date(a.createdAt);
    return [...assets].sort((a, b) => {
        const x = value(a);
        const y = value(b);
        return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'asc' ? 1 : -1);
    });
}

/** S11 Media: the project's uploads and fonts, in folders, with three views. */
function MediaPage() {
    const { projectId } = Route.useParams();
    const { data: assets } = useSuspenseQuery({
        ...projectAssetsQueryOptions(projectId),
        refetchInterval: 5000
    });
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const queryClient = useQueryClient();
    const hydrated = useHydrated();

    const [view, setView] = useLocalStorageValue<View>('media-view', 'grid');
    const [kind, setKind] = useLocalStorageValue<Kind>('project-assets-kind-filter', 'media');
    const [sort, setSort] = useLocalStorageValue<Sort>('media-sort', 'date-desc');
    const [folder, setFolder] = useState<string | null>(null);
    const [preview, setPreview] = useState<{
        src: string;
        name: string;
        isVideo: boolean;
        blurhash?: string | null;
        sizes?: number[] | null;
    } | null>(null);
    const [deleting, setDeleting] = useState<Asset | null>(null);
    const [moving, setMoving] = useState<{ ids: string[]; title: string; current?: string } | null>(
        null
    );
    const manager = useMediaFolders(projectId, projectAssetsQueryOptions(projectId).queryKey);

    const canEdit = canEditIn(project, user);
    const own = useCallback(
        (asset: Asset) => !asset.public && asset.projectId === projectId,
        [projectId]
    );
    const folders = manager.folders;
    const place = folder && !folders.includes(folder) ? null : folder;
    const inPlace = useCallback(
        (asset: Asset, f: string | null) =>
            f === null || (own(asset) && (f ? inFolder(asset.folder, f) : !asset.folder)),
        [own]
    );

    const fonts = assets.filter((a) => isFontAsset(a));
    const shown = useMemo(() => {
        const filtered = sortAssetsFontsLast(assets ?? []).filter(
            (asset) => (kind === 'font') === isFontAsset(asset) && inPlace(asset as Asset, place)
        );
        return sorted(filtered as Asset[], sort);
    }, [assets, kind, place, inPlace, sort]);
    const selection = useMediaSelection(shown.filter(own).map((a) => a.id));
    const attention = assets.filter(
        (a) => assetProcessingLabel(toLibraryAsset(a)) === 'Processing failed'
    ).length;

    const refresh = useCallback(() => {
        void queryClient.invalidateQueries({
            queryKey: projectAssetsQueryOptions(projectId).queryKey
        });
    }, [projectId, queryClient]);
    const remove = useMutation({
        mutationFn: $deleteAsset,
        onSuccess: () => {
            refresh();
            toast.success((deleting?.name ?? 'File') + ' deleted');
            setDeleting(null);
        },
        onError: (e) => toast.error(e.message)
    });

    const retry = useMutation({
        mutationFn: (asset: Asset) => $retryAssetProcessing({ data: { id: asset.id } }),
        onSuccess: (_, asset) => {
            refresh();
            toast.success('Processing ' + asset.name + ' again');
        },
        onError: (e) => toast.error(e.message)
    });

    const openPreview = (asset: Asset) => {
        if (isFontAsset(asset) || assetProcessingLabel(toLibraryAsset(asset))) return;
        setPreview({
            src: `/api/assets/${asset.url}`,
            name: asset.name,
            isVideo: isVideoAsset(asset),
            blurhash: asset.blurhash,
            sizes: asset.sizes
        });
    };
    const actions = {
        preview: openPreview,
        download: (asset: Asset) => downloadAsset(`/api/assets/${asset.url}`, asset.name),
        move:
            canEdit &&
            ((asset: Asset) =>
                setMoving({ ids: [asset.id], title: asset.name, current: asset.folder ?? '' })),
        remove: canEdit && ((asset: Asset) => setDeleting(asset)),
        retry: (asset: Asset) =>
            !!user &&
            processing(asset) === 'Processing failed' &&
            mayRetryProcessing(user, asset.createdBy, canEdit) &&
            (() => retry.mutate(asset)),
        own,
        select: canEdit ? selection : null,
        drag: (e: DragEvent, asset: Asset) =>
            dragMediaItems(e, selection.has(asset.id) ? selection.selected : [asset.id])
    };

    const upload = (
        <UploadDialog
            projectId={projectId}
            trigger={
                <Button>
                    <UploadSimpleIcon aria-hidden />
                    Upload
                </Button>
            }
            onUploadComplete={refresh}
            folders={canEdit ? manager : undefined}
            folder={place ?? ''}
        />
    );
    const media = assets.length - fonts.length;
    const total = assets.filter(own).reduce((n, a) => n + a.size, 0);

    if (!hydrated)
        return (
            <div className={STUDIO_PAGE}>
                <Skeleton className="mb-8 h-12 w-64" />
                <Skeleton className="block h-64" />
            </div>
        );
    if (!assets.length)
        return (
            <div className={STUDIO_PAGE}>
                <PageHead
                    title="Media"
                    description="Nothing uploaded yet. Files you add here can go on any slide."
                    actions={upload}
                />
                <EmptyState
                    className="mt-8"
                    icon={UploadSimpleIcon}
                    title="Upload images, video, data or fonts"
                    body="Large images become deep-zoom tiles and video is prepared for the wall. Fonts join the editor’s font list."
                    action={upload}
                />
            </div>
        );
    return (
        <div className={STUDIO_PAGE}>
            <PageHead
                title="Media"
                description={
                    media +
                    (media === 1 ? ' file' : ' files') +
                    ' and ' +
                    fonts.length +
                    (fonts.length === 1 ? ' font' : ' fonts') +
                    ' · ' +
                    bytes(total) +
                    (attention ? ' · ' + attention + ' need attention' : '')
                }
                actions={upload}
            />
            <div className="mt-8 grid grid-cols-[13rem_minmax(0,1fr)] gap-8 max-md:grid-cols-1 max-md:gap-4">
                <nav aria-label="Folders" className="max-md:max-h-64 max-md:overflow-y-auto">
                    <FolderList
                        manager={manager}
                        current={place}
                        onChange={(f) => {
                            setFolder(f);
                            selection.clear();
                        }}
                        count={(f) =>
                            assets.filter(
                                (a) =>
                                    (kind === 'font') === isFontAsset(a) && inPlace(a as Asset, f)
                            ).length
                        }
                        manage={canEdit}
                    />
                </nav>
                <div className="flex min-w-0 flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <SegmentedControl
                            aria-label="Kind"
                            value={[kind]}
                            onValueChange={([v]) => v && setKind(v as Kind)}
                        >
                            <SegmentedControlItem value="media">
                                <ImageIcon aria-hidden /> Media
                            </SegmentedControlItem>
                            <SegmentedControlItem value="font">
                                <TextAaIcon aria-hidden /> Fonts
                            </SegmentedControlItem>
                        </SegmentedControl>
                        <span className="grow" />
                        <Select
                            items={SORTS}
                            value={sort}
                            onValueChange={(v) => setSort(v as Sort)}
                        >
                            <SelectTrigger aria-label="Sort" className="w-44">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {SORTS.map((s) => (
                                    <SelectItem key={s.value} value={s.value}>
                                        {s.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <SegmentedControl
                            aria-label="View"
                            value={[view]}
                            onValueChange={([v]) => v && setView(v as View)}
                        >
                            <SegmentedControlItem value="grid" aria-label="Grid">
                                <SquaresFourIcon aria-hidden />
                            </SegmentedControlItem>
                            <SegmentedControlItem value="list" aria-label="List with previews">
                                <RowsIcon aria-hidden />
                            </SegmentedControlItem>
                            <SegmentedControlItem value="compact" aria-label="Compact list">
                                <ListIcon aria-hidden />
                            </SegmentedControlItem>
                        </SegmentedControl>
                    </div>
                    {selection.selected.length ? (
                        <div
                            role="toolbar"
                            aria-label="Selected files"
                            className="flex flex-wrap items-center gap-3 rounded-box border border-line bg-panel px-3 py-2"
                        >
                            <span className="font-medium">
                                {selection.selected.length} selected
                            </span>
                            <Button
                                variant="outline"
                                onClick={() =>
                                    setMoving({
                                        ids: selection.selected,
                                        title:
                                            selection.selected.length === 1
                                                ? '1 file'
                                                : selection.selected.length + ' files'
                                    })
                                }
                            >
                                <FolderIcon aria-hidden /> Move to folder…
                            </Button>
                            <span className="grow" />
                            <Button variant="ghost" onClick={selection.clear}>
                                Clear selection
                            </Button>
                        </div>
                    ) : null}
                    {!shown.length ? (
                        <EmptyState
                            icon={kind === 'font' ? TextAaIcon : FolderOpenIcon}
                            title={kind === 'font' ? 'No fonts yet' : 'Nothing in this folder'}
                            body={
                                kind === 'font'
                                    ? 'Upload WOFF2 files. They join the font list in the editor.'
                                    : canEdit
                                      ? 'Drag media here from another folder, or upload into it.'
                                      : 'Nothing has been put here yet.'
                            }
                            action={upload}
                        />
                    ) : view === 'grid' ? (
                        <Grid assets={shown} actions={actions} />
                    ) : view === 'list' ? (
                        <List assets={shown} actions={actions} />
                    ) : (
                        <Compact assets={shown} actions={actions} />
                    )}
                </div>
            </div>
            <AssetPreviewPortal preview={preview} onClose={() => setPreview(null)} />
            <MoveToFolderDialog
                manager={manager}
                ids={moving?.ids ?? null}
                title={moving?.title ?? ''}
                current={moving?.current}
                onClose={() => {
                    if (moving && moving.ids.length > 1) selection.clear();
                    setMoving(null);
                }}
            />
            <ConfirmDialog
                open={!!deleting}
                onOpenChange={(open) => !open && !remove.isPending && setDeleting(null)}
                title={'Delete ' + (deleting?.name ?? '') + '?'}
                description="It is removed from this project’s media."
                confirmLabel="Delete"
                pendingLabel="Deleting…"
                pending={remove.isPending}
                danger
                onConfirm={() => deleting && remove.mutate({ data: { id: deleting.id } })}
            />
        </div>
    );
}

type Actions = {
    preview: (asset: Asset) => void;
    download: (asset: Asset) => void;
    move: false | ((asset: Asset) => void);
    remove: false | ((asset: Asset) => void);
    /** Retries failed processing, when this person may (decision 103). */
    retry: (asset: Asset) => false | (() => void);
    own: (asset: Asset) => boolean;
    select: ReturnType<typeof useMediaSelection> | null;
    drag: (e: DragEvent, asset: Asset) => void;
};

/** A checkbox for the selection, on this project's own files when they can be moved. */
function Pick({
    asset,
    actions,
    className
}: {
    asset: Asset;
    actions: Actions;
    className?: string;
}) {
    const select = actions.select;
    if (!select || !actions.own(asset)) return className ? null : <span className="size-4.5" />;
    return (
        <Checkbox
            aria-label={'Select ' + asset.name}
            checked={select.has(asset.id)}
            onCheckedChange={() => select.toggle(asset.id)}
            onClick={(e) => {
                if (e.shiftKey) {
                    e.preventDefault();
                    select.toggle(asset.id, true);
                }
            }}
            className={className}
        />
    );
}

/** Row behaviour: click or Enter shows it full size; Shift and ⌘/Ctrl-click select. */
function rowOf(asset: Asset, actions: Actions) {
    const viewable = !isFontAsset(asset) && !processing(asset);
    const select = actions.select && actions.own(asset) ? actions.select : null;
    return {
        ...mediaRow({
            name: asset.name,
            open: viewable ? () => actions.preview(asset) : undefined,
            select: select ? (range: boolean) => select.toggle(asset.id, range) : undefined
        }),
        ...(select
            ? { draggable: true, onDragStart: (e: DragEvent) => actions.drag(e, asset) }
            : {}),
        'aria-selected': select ? select.has(asset.id) : undefined
    };
}

function processing(asset: Asset) {
    return assetProcessingLabel(toLibraryAsset(asset));
}

function Thumb({ asset, className }: { asset: Asset; className?: string }) {
    const label = processing(asset);
    if (isFontAsset(asset))
        return <FontPlaceholder name={asset.name} className={cn('size-full', className)} />;
    if (label) {
        return (
            <div
                className={cn('grid size-full place-items-center bg-raised text-text-3', className)}
            >
                <KindIcon asset={asset} className="size-6" />
            </div>
        );
    }
    return (
        <ProjectImage
            src={asset.previewUrl ?? asset.url}
            blurhash={asset.blurhash ?? undefined}
            sizes={asset.sizes ?? undefined}
            alt=""
            className={cn('size-full', className)}
            imgClassName="object-cover"
            loading="lazy"
            fetchPriority="low"
        />
    );
}

function State({ asset }: { asset: Asset }) {
    const label = processing(asset);
    if (!label) return null;
    return <Status tone={label === 'Processing failed' ? 'err' : 'neutral'}>{label}</Status>;
}

function More({ asset, actions }: { asset: Asset; actions: Actions }) {
    const viewable = !isFontAsset(asset) && !processing(asset);
    const own = actions.own(asset);
    const retry = actions.retry(asset);
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <Button variant="ghost" size="icon-sm" aria-label={'More for ' + asset.name} />
                }
            >
                <DotsThreeIcon weight="bold" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem disabled={!viewable} onClick={() => actions.preview(asset)}>
                    <EyeIcon aria-hidden /> Full size
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => actions.download(asset)}>
                    <DownloadIcon aria-hidden /> Download original
                </DropdownMenuItem>
                {retry && (
                    <DropdownMenuItem onClick={retry}>
                        <ArrowClockwiseIcon aria-hidden /> Retry processing
                    </DropdownMenuItem>
                )}
                {actions.move && own && (
                    <DropdownMenuItem onClick={() => actions.move && actions.move(asset)}>
                        <FolderIcon aria-hidden /> Move to folder…
                    </DropdownMenuItem>
                )}
                {actions.remove && own && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            variant="destructive"
                            onClick={() => actions.remove && actions.remove(asset)}
                        >
                            <TrashIcon aria-hidden /> Delete…
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function Name({ asset, shared }: { asset: Asset; shared: boolean }) {
    return (
        <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium" title={asset.name}>
                {asset.name}
            </span>
            {shared && <span className="shrink-0 text-text-3">Shared</span>}
        </span>
    );
}

function Grid({ assets, actions }: { assets: Asset[]; actions: Actions }) {
    return (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4 max-md:grid-cols-2 max-md:gap-3">
            {assets.map((asset) => {
                const viewable = !isFontAsset(asset) && !processing(asset);
                const picked = !!actions.select?.has(asset.id);
                return (
                    <li key={asset.id} className="group/tile relative flex min-w-0 flex-col gap-2">
                        <div
                            {...rowOf(asset, actions)}
                            className={cn(
                                'aspect-[4/3] overflow-hidden rounded-box border border-line bg-raised outline-accent focus-visible:outline-2 focus-visible:outline-offset-2',
                                viewable && 'cursor-zoom-in',
                                picked && 'outline-2 outline-offset-2'
                            )}
                        >
                            <Thumb asset={asset} />
                        </div>
                        <Pick
                            asset={asset}
                            actions={actions}
                            className={cn(
                                'absolute top-2 left-2 bg-field',
                                !actions.select?.selected.length &&
                                    'opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 touch-only:opacity-100'
                            )}
                        />
                        <div className="flex min-w-0 items-start gap-1">
                            <div className="flex min-w-0 flex-1 flex-col">
                                <Name asset={asset} shared={!actions.own(asset)} />
                                <span className="truncate text-text-2">
                                    {processing(asset) ? (
                                        <State asset={asset} />
                                    ) : (
                                        bytes(asset.size)
                                    )}
                                </span>
                            </div>
                            <More asset={asset} actions={actions} />
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}

function List({ assets, actions }: { assets: Asset[]; actions: Actions }) {
    return (
        <ul className="divide-y divide-line rounded-box border border-line">
            {assets.map((asset) => {
                const viewable = !isFontAsset(asset) && !processing(asset);
                return (
                    <li
                        key={asset.id}
                        {...rowOf(asset, actions)}
                        className={cn(
                            'flex items-center gap-4 px-3 py-2.5 outline-accent hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2',
                            viewable && 'cursor-zoom-in',
                            actions.select?.has(asset.id) && 'bg-accent-bg'
                        )}
                    >
                        {actions.select ? <Pick asset={asset} actions={actions} /> : null}
                        <div className="h-14 w-20 shrink-0 overflow-hidden rounded-ctl border border-line bg-raised">
                            <Thumb asset={asset} />
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <Name asset={asset} shared={!actions.own(asset)} />
                            <span className="flex flex-wrap items-center gap-x-3 text-text-2">
                                <span className="inline-flex items-center gap-1">
                                    <KindIcon asset={asset} className="size-3.5" />
                                    {typeOf(asset)}
                                </span>
                                <span>{bytes(asset.size)}</span>
                                {asset.folder && (
                                    <span className="inline-flex items-center gap-1 max-md:hidden">
                                        <FolderIcon className="size-3.5" aria-hidden />
                                        {folderLabel(asset.folder)}
                                    </span>
                                )}
                                <State asset={asset} />
                            </span>
                        </div>
                        <DateDisplay
                            value={asset.createdAt}
                            className="shrink-0 text-text-2 max-md:hidden"
                        />
                        <More asset={asset} actions={actions} />
                    </li>
                );
            })}
        </ul>
    );
}

function Compact({ assets, actions }: { assets: Asset[]; actions: Actions }) {
    const select = actions.select;
    const all =
        !!select &&
        select.selected.length > 0 &&
        select.selected.length === assets.filter(actions.own).length;
    return (
        <div className="overflow-x-auto rounded-box border border-line">
            <table className="w-full table-fixed text-left">
                <thead className="border-b border-line text-text-2">
                    <tr>
                        {select ? (
                            <th className="w-10 pl-4">
                                <Checkbox
                                    aria-label="Select all shown"
                                    checked={all}
                                    indeterminate={!all && select.selected.length > 0}
                                    onCheckedChange={(on) => select.all(on)}
                                />
                            </th>
                        ) : null}
                        <th className="px-4 py-2.5 font-medium">Name</th>
                        <th className="w-28 px-4 py-2.5 font-medium max-md:hidden">Kind</th>
                        <th className="w-24 px-4 py-2.5 text-right font-medium">Size</th>
                        <th className="w-36 px-4 py-2.5 font-medium max-md:hidden">Added</th>
                        <th className="w-12" aria-label="Actions" />
                    </tr>
                </thead>
                <tbody className="divide-y divide-line">
                    {assets.map((asset) => {
                        const viewable = !isFontAsset(asset) && !processing(asset);
                        return (
                            <tr
                                key={asset.id}
                                {...rowOf(asset, actions)}
                                className={cn(
                                    'outline-accent hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2',
                                    viewable && 'cursor-zoom-in',
                                    select?.has(asset.id) && 'bg-accent-bg'
                                )}
                            >
                                {select ? (
                                    <td className="pl-4">
                                        <Pick asset={asset} actions={actions} />
                                    </td>
                                ) : null}
                                <td className="px-4 py-1.5">
                                    <Name asset={asset} shared={!actions.own(asset)} />
                                    <State asset={asset} />
                                </td>
                                <td className="px-4 py-1.5 whitespace-nowrap text-text-2 max-md:hidden">
                                    {typeOf(asset)}
                                </td>
                                <td className="px-4 py-1.5 text-right whitespace-nowrap text-text-2 tabular-nums">
                                    {bytes(asset.size)}
                                </td>
                                <td className="px-4 py-1.5 whitespace-nowrap text-text-2 max-md:hidden">
                                    <DateDisplay value={asset.createdAt} />
                                </td>
                                <td className="px-2 py-1">
                                    <More asset={asset} actions={actions} />
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
