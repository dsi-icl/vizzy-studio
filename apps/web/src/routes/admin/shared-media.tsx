import {
    DotsThreeIcon,
    DownloadIcon,
    EyeIcon,
    FileIcon,
    FolderIcon,
    FolderOpenIcon,
    FileTextIcon,
    ImageIcon,
    ListIcon,
    MagnifyingGlassIcon,
    RowsIcon,
    SquaresFourIcon,
    TrashIcon,
    UploadSimpleIcon,
    VideoCameraIcon
} from '@phosphor-icons/react';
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
import { SkeletonRows } from '@repo/ui/components/skeleton';
import { useLocalStorageValue } from '@repo/ui/hooks/use-localstorage-value';
import { cn } from '@repo/ui/lib/utils';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, useHydrated } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { AssetPreviewPortal, downloadAsset, isVideoAsset } from '~/components/AssetPreviewOverlay';
import { FontPlaceholder } from '~/components/FontPlaceholder';
import { useAdminState } from '~/components/library/AdminMemory';
import {
    FolderList,
    MoveToFolderDialog,
    dragMediaItems,
    folderLabel,
    useMediaFolders
} from '~/components/media/MediaFolders';
import { mediaRow, useMediaSelection } from '~/components/media/mediaRows';
import { bytes } from '~/components/operations/parts';
import { FilterSelect, SearchBox } from '~/components/ResourceTable';
import { UploadDialog } from '~/components/UploadDialog';
import { PUBLIC_ASSET_PROJECT_ID } from '~/lib/constants';
import {
    assetProcessingLabel,
    isFontAsset,
    sortAssetsFontsLast,
    toLibraryAsset
} from '~/lib/mediaUtils';
import { $adminDeletePublicAsset, $adminGetUploadToken } from '~/server/admin.fns';
import { adminPublicAssetsQueryOptions } from '~/server/admin.queries';

type Asset = Omit<AssetDocument, '_id' | '_version'>;
type View = 'list' | 'list-preview' | 'grid';
type Kind = 'media' | 'font';
type Sort = 'name' | 'size' | 'createdAt';

export const Route = createFileRoute('/admin/shared-media')({
    loader: ({ context }) => context.queryClient.ensureQueryData(adminPublicAssetsQueryOptions()),
    component: SharedMedia,
    head: () => ({ meta: [{ title: 'Shared media · Operations · Vizzy Studio' }] })
});

const typeOf = (asset: { mimeType?: string | null; name: string }) =>
    asset.mimeType || (isFontAsset(asset) ? 'font/woff2' : 'application/octet-stream');
function TypeIcon({ asset }: { asset: Asset }) {
    const type = typeOf(asset);
    const Icon = type.startsWith('image/')
        ? ImageIcon
        : type.startsWith('video/')
          ? VideoCameraIcon
          : type.startsWith('font/')
            ? FileTextIcon
            : FileIcon;
    return <Icon className="size-3.5 shrink-0" />;
}

function SharedMedia() {
    const hydrated = useHydrated();
    const { data: assets } = useSuspenseQuery({
        ...adminPublicAssetsQueryOptions(),
        refetchInterval: 5000
    });
    const client = useQueryClient();
    const [view, setView] = useLocalStorageValue<View>('assets-view', 'list');
    const [kind, setKind] = useLocalStorageValue<Kind>('admin-assets-kind-filter', 'media');
    const [sort, setSort] = useAdminState<{ key: Sort; desc: boolean } | null>('assets:sort', null);
    const [search, setSearch] = useAdminState('assets:term', '');
    const [folder, setFolder] = useAdminState<string | null>('assets:folder', null);
    const [term] = useDebouncedValue(search.trim().toLowerCase(), { wait: 180 });
    const [preview, setPreview] = useState<{
        src: string;
        name: string;
        isVideo: boolean;
        blurhash?: string;
        sizes?: number[];
    } | null>(null);
    const [remove, setRemove] = useState<{ id: string; name: string } | null>(null);
    const [moving, setMoving] = useState<{ ids: string[]; title: string; current?: string } | null>(
        null
    );
    const folders = useMediaFolders(
        PUBLIC_ASSET_PROJECT_ID,
        adminPublicAssetsQueryOptions().queryKey
    );
    const place =
        folder !== null && folder !== '' && !folders.folders.includes(folder) ? null : folder;

    const inPlace = (a: Asset, f: string | null) =>
        f === null ? true : f ? inFolder(a.folder, f) : !a.folder;
    const shown = useMemo(() => {
        const list = sortAssetsFontsLast(assets ?? [])
            .filter((a) => !term || a.name.toLowerCase().includes(term))
            .filter((a) => (kind === 'font' ? isFontAsset(a) : !isFontAsset(a)))
            .filter((a) => inPlace(a as Asset, place)) as Asset[];
        if (!sort) return list;
        const by = (a: Asset, b: Asset) =>
            sort.key === 'name'
                ? a.name.localeCompare(b.name)
                : sort.key === 'size'
                  ? a.size - b.size
                  : Number(a.createdAt) - Number(b.createdAt);
        return [...list].sort((a, b) => (sort.desc ? by(b, a) : by(a, b)));
    }, [assets, kind, term, sort, place]);
    const selection = useMediaSelection(shown.map((a) => a.id));

    const del = useMutation({
        mutationFn: (id: string) => $adminDeletePublicAsset({ data: { id } }),
        onSuccess: () => {
            void client.invalidateQueries({ queryKey: adminPublicAssetsQueryOptions().queryKey });
            toast.success('Deleted ' + (remove?.name ?? 'the file'));
            setRemove(null);
        },
        onError: (e: Error) => toast.error(e.message)
    });
    const uploaded = () =>
        void client.invalidateQueries({ queryKey: adminPublicAssetsQueryOptions().queryKey });
    const busy = (asset: Asset) => assetProcessingLabel(toLibraryAsset(asset));
    const canPreview = (asset: Asset) => !isFontAsset(asset) && !busy(asset);
    const open = (asset: Asset) => {
        if (!canPreview(asset)) return;
        setPreview({
            src: `/api/assets/${asset.url}`,
            name: asset.name,
            isVideo: isVideoAsset(asset),
            blurhash: asset.blurhash ?? undefined,
            sizes: asset.sizes ?? undefined
        });
    };
    const dragged = (asset: Asset) => (selection.has(asset.id) ? selection.selected : [asset.id]);
    const upload = (trigger: React.ReactElement) => (
        <UploadDialog
            projectId={PUBLIC_ASSET_PROJECT_ID}
            trigger={trigger}
            createTokenFn={() => $adminGetUploadToken()}
            onUploadComplete={uploaded}
            folders={folders}
            folder={place ?? ''}
        />
    );
    function actions(asset: Asset) {
        return (
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <Button
                            variant="ghost"
                            size="icon"
                            aria-label={'Actions for ' + asset.name}
                        />
                    }
                >
                    <DotsThreeIcon weight="bold" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem disabled={!canPreview(asset)} onClick={() => open(asset)}>
                        <EyeIcon /> Preview
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onClick={() => downloadAsset(`/api/assets/${asset.url}`, asset.name)}
                    >
                        <DownloadIcon /> Download
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onClick={() =>
                            setMoving({
                                ids: [asset.id],
                                title: asset.name,
                                current: asset.folder ?? ''
                            })
                        }
                    >
                        <FolderIcon /> Move to folder…
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        variant="destructive"
                        disabled={del.isPending}
                        onClick={() => setRemove({ id: asset.id, name: asset.name })}
                    >
                        <TrashIcon /> Delete
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        );
    }
    function pick(asset: Asset, className?: string) {
        return (
            <Checkbox
                aria-label={'Select ' + asset.name}
                checked={selection.has(asset.id)}
                onCheckedChange={() => selection.toggle(asset.id)}
                onClick={(e) => {
                    if (e.shiftKey) {
                        e.preventDefault();
                        selection.toggle(asset.id, true);
                    }
                }}
                className={className}
            />
        );
    }
    function thumb(asset: Asset, className: string) {
        const label = busy(asset);
        if (label)
            return (
                <output
                    className={
                        className +
                        ' grid place-items-center rounded-ctl bg-hover p-1 text-center text-xs text-text-2'
                    }
                >
                    {label}
                </output>
            );
        if (isFontAsset(asset))
            return <FontPlaceholder name={asset.name} className={className + ' rounded-ctl'} />;
        return (
            <ProjectImage
                src={asset.previewUrl ?? asset.url}
                blurhash={asset.blurhash ?? undefined}
                sizes={asset.sizes ?? undefined}
                alt=""
                className={className + ' overflow-hidden rounded-ctl bg-hover'}
                imgClassName="object-cover"
            />
        );
    }
    const header = (key: Sort, name: string, width?: string) => (
        <th
            scope="col"
            className={cn('px-4 py-2.5 text-left font-medium text-text-2', width)}
            aria-sort={sort?.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}
        >
            <button
                type="button"
                className="hover:text-text"
                onClick={() =>
                    setSort(
                        sort?.key === key
                            ? sort.desc
                                ? null
                                : { key, desc: true }
                            : { key, desc: false }
                    )
                }
            >
                {name}
                {sort?.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}
            </button>
        </th>
    );
    const row = (asset: Asset) =>
        mediaRow({
            name: asset.name,
            open: canPreview(asset) ? () => open(asset) : undefined,
            select: (range) => selection.toggle(asset.id, range)
        });
    const all = shown.length > 0 && selection.selected.length === shown.length;
    const count = (f: string | null) =>
        (assets as Asset[]).filter((a) => (kind === 'font') === isFontAsset(a) && inPlace(a, f))
            .length;

    return (
        <>
            <PageHead
                title="Shared media"
                actions={upload(
                    <Button>
                        <UploadSimpleIcon /> Upload
                    </Button>
                )}
            />
            {!hydrated ? (
                <SkeletonRows rows={6} />
            ) : (
                <div className="grid grid-cols-[13rem_minmax(0,1fr)] gap-8 max-md:grid-cols-1 max-md:gap-4">
                    <nav aria-label="Folders" className="max-md:max-h-64 max-md:overflow-y-auto">
                        <FolderList
                            manager={folders}
                            current={place}
                            onChange={(f) => {
                                setFolder(f);
                                selection.clear();
                            }}
                            count={count}
                            manage
                            allLabel="All shared media"
                        />
                    </nav>
                    <div className="flex min-w-0 flex-col gap-4">
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchBox
                                placeholder="Search shared media"
                                value={search}
                                onChange={setSearch}
                            />
                            <SegmentedControl
                                aria-label="Kind"
                                value={[kind]}
                                onValueChange={([v]) => v && setKind(v as Kind)}
                            >
                                <SegmentedControlItem value="media">Media</SegmentedControlItem>
                                <SegmentedControlItem value="font">Fonts</SegmentedControlItem>
                            </SegmentedControl>
                            <FilterSelect
                                label="Sort"
                                all="Default order"
                                value={sort ? sort.key + (sort.desc ? ':desc' : ':asc') : ''}
                                options={[
                                    ['name:asc', 'Name, A to Z'],
                                    ['name:desc', 'Name, Z to A'],
                                    ['size:desc', 'Largest first'],
                                    ['size:asc', 'Smallest first'],
                                    ['createdAt:desc', 'Newest first'],
                                    ['createdAt:asc', 'Oldest first']
                                ]}
                                onChange={(v) => {
                                    const [key, dir] = v.split(':');
                                    setSort(v ? { key: key as Sort, desc: dir === 'desc' } : null);
                                }}
                            />
                            <span className="grow" />
                            <SegmentedControl
                                aria-label="View"
                                value={[view]}
                                onValueChange={([v]) => v && setView(v as View)}
                            >
                                <SegmentedControlItem value="list" aria-label="List">
                                    <ListIcon />
                                </SegmentedControlItem>
                                <SegmentedControlItem
                                    value="list-preview"
                                    aria-label="List with previews"
                                >
                                    <RowsIcon />
                                </SegmentedControlItem>
                                <SegmentedControlItem value="grid" aria-label="Grid">
                                    <SquaresFourIcon />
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
                                    <FolderIcon /> Move to folder…
                                </Button>
                                <span className="grow" />
                                <Button variant="ghost" onClick={selection.clear}>
                                    Clear selection
                                </Button>
                            </div>
                        ) : (
                            <p className="text-ui text-text-2" aria-live="polite">
                                {shown.length} {kind === 'font' ? 'fonts' : 'files'}
                                {place
                                    ? ' in ' + folderLabel(place)
                                    : place === ''
                                      ? ' unfiled'
                                      : ''}
                                {term ? ' match “' + search.trim() + '”' : ''}
                            </p>
                        )}
                        {shown.length === 0 ? (
                            <EmptyState
                                icon={
                                    term
                                        ? MagnifyingGlassIcon
                                        : place !== null
                                          ? FolderOpenIcon
                                          : kind === 'font'
                                            ? FileTextIcon
                                            : ImageIcon
                                }
                                title={
                                    term
                                        ? 'Nothing matches'
                                        : place !== null
                                          ? 'Nothing in this folder'
                                          : kind === 'font'
                                            ? 'No shared fonts yet'
                                            : 'No shared media yet'
                                }
                                body={
                                    term
                                        ? 'Try another name or clear the search.'
                                        : place !== null
                                          ? 'Drag shared media here, or upload into it.'
                                          : 'Upload files once and every project can use them.'
                                }
                                action={
                                    term ? (
                                        <Button variant="outline" onClick={() => setSearch('')}>
                                            Clear search
                                        </Button>
                                    ) : (
                                        upload(<Button variant="outline">Upload</Button>)
                                    )
                                }
                            />
                        ) : view === 'grid' ? (
                            <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-4">
                                {shown.map((asset) => (
                                    <li
                                        key={asset.id}
                                        className="group/tile relative flex min-w-0 flex-col gap-2"
                                    >
                                        <div
                                            {...row(asset)}
                                            draggable
                                            onDragStart={(e) => dragMediaItems(e, dragged(asset))}
                                            className={cn(
                                                'rounded-ctl outline-accent focus-visible:outline-2',
                                                canPreview(asset) && 'cursor-zoom-in',
                                                selection.has(asset.id) &&
                                                    'outline-2 outline-offset-2'
                                            )}
                                        >
                                            {thumb(asset, 'aspect-square w-full')}
                                        </div>
                                        {pick(
                                            asset,
                                            cn(
                                                'absolute top-2 left-2 bg-field',
                                                !selection.selected.length &&
                                                    'opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 touch-only:opacity-100'
                                            )
                                        )}
                                        <div className="flex items-center gap-1">
                                            <div className="min-w-0 flex-1">
                                                <div
                                                    className="truncate text-ui font-medium"
                                                    title={asset.name}
                                                >
                                                    {asset.name}
                                                </div>
                                                <div className="font-mono text-xs text-text-2">
                                                    {bytes(asset.size)}
                                                </div>
                                            </div>
                                            {actions(asset)}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <div className="overflow-x-auto rounded-box border border-line">
                                <table className="w-full table-fixed text-body">
                                    <thead className="border-b border-line bg-panel text-ui">
                                        <tr>
                                            <th scope="col" className="w-10 pl-4">
                                                <Checkbox
                                                    aria-label="Select all shown"
                                                    checked={all}
                                                    indeterminate={
                                                        !all && selection.selected.length > 0
                                                    }
                                                    onCheckedChange={(on) => selection.all(on)}
                                                />
                                            </th>
                                            <th
                                                scope="col"
                                                className={cn(
                                                    'px-4 py-2.5',
                                                    view === 'list-preview' ? 'w-24' : 'w-16'
                                                )}
                                            >
                                                <span className="sr-only">Preview</span>
                                            </th>
                                            {header('name', 'Name')}
                                            {header('size', 'Size', 'w-28')}
                                            {header('createdAt', 'Date added', 'w-40')}
                                            <th scope="col" className="w-14 px-4 py-2.5">
                                                <span className="sr-only">Actions</span>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {shown.map((asset) => (
                                            <tr
                                                key={asset.id}
                                                {...row(asset)}
                                                draggable
                                                onDragStart={(e) =>
                                                    dragMediaItems(e, dragged(asset))
                                                }
                                                aria-selected={selection.has(asset.id)}
                                                className={cn(
                                                    'border-b border-line outline-accent last:border-b-0 hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2',
                                                    canPreview(asset) && 'cursor-zoom-in',
                                                    selection.has(asset.id) && 'bg-accent-bg'
                                                )}
                                            >
                                                <td className="pl-4">{pick(asset)}</td>
                                                <td className="px-4 py-2">
                                                    {thumb(
                                                        asset,
                                                        view === 'list-preview'
                                                            ? 'block size-16'
                                                            : 'block size-8'
                                                    )}
                                                </td>
                                                <td className="px-4 py-2">
                                                    <div className="font-medium wrap-anywhere">
                                                        {asset.name}
                                                    </div>
                                                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-ui text-text-2">
                                                        <span className="inline-flex items-center gap-1">
                                                            <TypeIcon asset={asset} />
                                                            {typeOf(asset)}
                                                        </span>
                                                        {asset.folder && place === null ? (
                                                            <span className="inline-flex min-w-0 items-center gap-1 wrap-anywhere">
                                                                <FolderIcon className="size-3.5 shrink-0" />
                                                                {folderLabel(asset.folder)}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-2 font-mono text-ui whitespace-nowrap text-text-2">
                                                    {bytes(asset.size)}
                                                </td>
                                                <td className="px-4 py-2 whitespace-nowrap text-text-2">
                                                    <DateDisplay value={asset.createdAt} />
                                                </td>
                                                <td className="px-4 py-2 text-right">
                                                    {actions(asset)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>
            )}
            <AssetPreviewPortal preview={preview} onClose={() => setPreview(null)} />
            <MoveToFolderDialog
                manager={folders}
                ids={moving?.ids ?? null}
                title={moving?.title ?? ''}
                current={moving?.current}
                onClose={() => {
                    if (moving && moving.ids.length > 1) selection.clear();
                    setMoving(null);
                }}
            />
            <ConfirmDialog
                open={remove !== null}
                onOpenChange={(v) => {
                    if (!v) setRemove(null);
                }}
                danger
                title={'Delete “' + (remove?.name ?? '') + '”?'}
                description="It leaves shared media for every project. Slides that use it can no longer show it."
                confirmLabel="Delete"
                pendingLabel="Deleting…"
                pending={del.isPending}
                onConfirm={() => remove && del.mutate(remove.id)}
            />
        </>
    );
}
