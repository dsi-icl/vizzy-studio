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
    UploadSimpleIcon,
    VideoCameraIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import type { AssetDocument } from '@repo/db/documents';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { DateDisplay } from '@repo/ui/components/date-display';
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
import { EmptyState } from '@repo/ui/components/feedback';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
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
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { AssetPreviewPortal, downloadAsset, isVideoAsset } from '~/components/AssetPreviewOverlay';
import { FontPlaceholder } from '~/components/FontPlaceholder';
import { UploadDialog } from '~/components/UploadDialog';
import { isAdmin } from '~/lib/authz';
import {
    assetProcessingLabel,
    isFontAsset,
    sortAssetsFontsLast,
    toLibraryAsset
} from '~/lib/mediaUtils';
import { $moveMediaToFolder } from '~/server/mediaFolders.fns';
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

const PAGE = 'mx-auto w-full max-w-[1440px] px-gutter py-8 max-lg:px-6 max-md:px-4';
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
    const [moving, setMoving] = useState<Asset | null>(null);
    const [destination, setDestination] = useState('');

    const canEdit =
        isAdmin(user?.role) ||
        project.collaborators.some(
            (c) => c.email === user?.email && ['owner', 'editor'].includes(c.role)
        );
    const own = useCallback(
        (asset: Asset) => !asset.public && asset.projectId === projectId,
        [projectId]
    );
    const folders = useMemo(() => {
        const paths = new Set<string>();
        for (const asset of assets) {
            if (!asset.folder || !own(asset)) continue;
            const parts = asset.folder.split('/');
            while (parts.length) {
                paths.add(parts.join('/'));
                parts.pop();
            }
        }
        return [...paths].sort();
    }, [assets, own]);

    const fonts = assets.filter((a) => isFontAsset(a));
    const shown = useMemo(() => {
        const filtered = sortAssetsFontsLast(assets ?? []).filter((asset) => {
            if ((kind === 'font') !== isFontAsset(asset)) return false;
            if (folder === null) return true;
            if (!own(asset)) return false;
            return folder
                ? asset.folder === folder || asset.folder?.startsWith(folder + '/')
                : !asset.folder;
        });
        return sorted(filtered as Asset[], sort);
    }, [assets, kind, folder, own, sort]);
    const attention = assets.filter(
        (a) => assetProcessingLabel(toLibraryAsset(a)) === 'Processing failed'
    ).length;

    const refresh = useCallback(() => {
        void queryClient.invalidateQueries({
            queryKey: projectAssetsQueryOptions(projectId).queryKey
        });
    }, [projectId, queryClient]);
    const move = useMutation({
        mutationFn: $moveMediaToFolder,
        onSuccess: async () => {
            await queryClient.invalidateQueries({
                queryKey: projectAssetsQueryOptions(projectId).queryKey
            });
            setFolder(destination.trim());
            setMoving(null);
            toast.success('Moved to ' + (destination.trim() || 'Unfiled'));
        },
        onError: (e) => toast.error(e.message)
    });
    const remove = useMutation({
        mutationFn: $deleteAsset,
        onSuccess: () => {
            refresh();
            toast.success((deleting?.name ?? 'File') + ' deleted');
            setDeleting(null);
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
            ((asset: Asset) => {
                setMoving(asset);
                setDestination(asset.folder ?? '');
            }),
        remove: canEdit && ((asset: Asset) => setDeleting(asset)),
        own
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
        />
    );
    const media = assets.length - fonts.length;
    const total = assets.filter(own).reduce((n, a) => n + a.size, 0);

    if (!hydrated)
        return (
            <div className={PAGE}>
                <Skeleton className="mb-8 h-12 w-64" />
                <Skeleton className="block h-64" />
            </div>
        );
    if (!assets.length)
        return (
            <div className={PAGE}>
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
        <div className={PAGE}>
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
                <nav aria-label="Folders" className="max-md:hidden">
                    <FolderList folders={folders} current={folder} onChange={setFolder} />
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
                        <div className="md:hidden">
                            <Select
                                items={[
                                    { value: '*', label: 'All folders' },
                                    { value: '', label: 'Unfiled' },
                                    ...folders.map((f) => ({ value: f, label: f }))
                                ]}
                                value={folder ?? '*'}
                                onValueChange={(v) => setFolder(v === '*' ? null : String(v))}
                            >
                                <SelectTrigger aria-label="Folder" className="w-44">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="*">All folders</SelectItem>
                                    <SelectItem value="">Unfiled</SelectItem>
                                    {folders.map((f) => (
                                        <SelectItem key={f} value={f}>
                                            {f}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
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
                    {!shown.length ? (
                        <EmptyState
                            icon={kind === 'font' ? TextAaIcon : FolderOpenIcon}
                            title={kind === 'font' ? 'No fonts yet' : 'Nothing in this folder'}
                            body={
                                kind === 'font'
                                    ? 'Upload WOFF2 files. They join the font list in the editor.'
                                    : 'Move media here from another folder, or upload it.'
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
            <Dialog
                open={!!moving}
                onOpenChange={(open) => !open && !move.isPending && setMoving(null)}
            >
                <DialogContent size="sm">
                    <DialogHeader>
                        <DialogTitle>Move to folder</DialogTitle>
                    </DialogHeader>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            if (moving)
                                move.mutate({
                                    data: {
                                        library: projectId,
                                        ids: [moving.id],
                                        folder: destination.trim()
                                    }
                                });
                        }}
                    >
                        <DialogBody className="flex flex-col gap-4">
                            <p className="break-all text-text-2">{moving?.name}</p>
                            <Field
                                id="media-destination"
                                label="Folder"
                                help="Choose a folder or type a new path. Use / for subfolders. Leave it empty for Unfiled."
                            >
                                <Input
                                    id="media-destination"
                                    list="media-folders"
                                    value={destination}
                                    onChange={(e) => setDestination(e.target.value)}
                                    maxLength={240}
                                    disabled={move.isPending}
                                    placeholder="Campaigns/Summer"
                                />
                            </Field>
                            <datalist id="media-folders">
                                {folders.map((f) => (
                                    <option key={f} value={f} />
                                ))}
                            </datalist>
                        </DialogBody>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                disabled={move.isPending}
                                onClick={() => setMoving(null)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={move.isPending}>
                                {move.isPending ? 'Moving…' : 'Move'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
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

function FolderList({
    folders,
    current,
    onChange
}: {
    folders: string[];
    current: string | null;
    onChange: (folder: string | null) => void;
}) {
    const item = (value: string | null, label: string, depth = 0) => (
        <li key={value ?? '*'}>
            <button
                type="button"
                aria-current={current === value || undefined}
                onClick={() => onChange(value)}
                style={{ paddingLeft: 12 + depth * 16 }}
                className="flex h-control w-full items-center gap-2 rounded-ctl pr-3 text-left text-text-2 hover:bg-hover hover:text-text aria-current:bg-hover aria-current:font-medium aria-current:text-text"
            >
                {current === value ? (
                    <FolderOpenIcon className="size-4 shrink-0" aria-hidden />
                ) : (
                    <FolderIcon className="size-4 shrink-0" aria-hidden />
                )}
                <span className="truncate">{label}</span>
            </button>
        </li>
    );
    return (
        <ul className="flex flex-col gap-0.5">
            {item(null, 'All media')}
            {item('', 'Unfiled')}
            {folders.map((f) => item(f, f.split('/').pop() ?? f, f.split('/').length))}
        </ul>
    );
}

type Actions = {
    preview: (asset: Asset) => void;
    download: (asset: Asset) => void;
    move: false | ((asset: Asset) => void);
    remove: false | ((asset: Asset) => void);
    own: (asset: Asset) => boolean;
};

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
                return (
                    <li key={asset.id} className="flex min-w-0 flex-col gap-2">
                        <button
                            type="button"
                            disabled={!viewable}
                            onClick={() => actions.preview(asset)}
                            aria-label={'Show ' + asset.name + ' full size'}
                            className="aspect-[4/3] overflow-hidden rounded-box border border-line bg-raised enabled:cursor-zoom-in"
                        >
                            <Thumb asset={asset} />
                        </button>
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
                    <li key={asset.id} className="flex items-center gap-4 px-3 py-2.5">
                        <button
                            type="button"
                            disabled={!viewable}
                            onClick={() => actions.preview(asset)}
                            aria-label={'Show ' + asset.name + ' full size'}
                            className="h-14 w-20 shrink-0 overflow-hidden rounded-ctl border border-line bg-raised enabled:cursor-zoom-in"
                        >
                            <Thumb asset={asset} />
                        </button>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <Name asset={asset} shared={!actions.own(asset)} />
                            <span className="flex flex-wrap items-center gap-x-3 text-text-2">
                                <span className="inline-flex items-center gap-1">
                                    <KindIcon asset={asset} className="size-3.5" />
                                    {typeOf(asset)}
                                </span>
                                <span>{bytes(asset.size)}</span>
                                {asset.folder && (
                                    <span className="max-md:hidden">{asset.folder}</span>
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
    return (
        <div className="overflow-x-auto rounded-box border border-line">
            <table className="w-full text-left">
                <thead className="border-b border-line text-text-2">
                    <tr>
                        <th className="px-4 py-2.5 font-medium">Name</th>
                        <th className="px-4 py-2.5 font-medium max-md:hidden">Kind</th>
                        <th className="px-4 py-2.5 text-right font-medium">Size</th>
                        <th className="px-4 py-2.5 font-medium max-md:hidden">Added</th>
                        <th className="w-10" aria-label="Actions" />
                    </tr>
                </thead>
                <tbody className="divide-y divide-line">
                    {assets.map((asset) => (
                        <tr key={asset.id}>
                            <td className="max-w-80 px-4 py-1.5">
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
                    ))}
                </tbody>
            </table>
        </div>
    );
}
