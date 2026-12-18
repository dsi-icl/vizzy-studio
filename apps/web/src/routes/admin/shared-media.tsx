import {
    DotsThreeIcon,
    DownloadIcon,
    EyeIcon,
    FileIcon,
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
import { Button } from '@repo/ui/components/button';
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
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, useHydrated } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { AssetPreviewPortal, downloadAsset, isVideoAsset } from '~/components/AssetPreviewOverlay';
import { FontPlaceholder } from '~/components/FontPlaceholder';
import { useAdminState } from '~/components/library/AdminMemory';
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
    head: () => ({ meta: [{ title: 'Shared media · Operations · Vizzy' }] })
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
    const [term] = useDebouncedValue(search.trim().toLowerCase(), { wait: 180 });
    const [preview, setPreview] = useState<{
        src: string;
        name: string;
        isVideo: boolean;
        blurhash?: string;
        sizes?: number[];
    } | null>(null);
    const [remove, setRemove] = useState<{ id: string; name: string } | null>(null);

    const shown = useMemo(() => {
        const list = sortAssetsFontsLast(assets ?? [])
            .filter((a) => !term || a.name.toLowerCase().includes(term))
            .filter((a) => (kind === 'font' ? isFontAsset(a) : !isFontAsset(a))) as Asset[];
        if (!sort) return list;
        const by = (a: Asset, b: Asset) =>
            sort.key === 'name'
                ? a.name.localeCompare(b.name)
                : sort.key === 'size'
                  ? a.size - b.size
                  : Number(a.createdAt) - Number(b.createdAt);
        return [...list].sort((a, b) => (sort.desc ? by(b, a) : by(a, b)));
    }, [assets, kind, term, sort]);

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
    const upload = (trigger: React.ReactElement) => (
        <UploadDialog
            projectId={PUBLIC_ASSET_PROJECT_ID}
            trigger={trigger}
            createTokenFn={() => $adminGetUploadToken()}
            onUploadComplete={uploaded}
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
            <button
                type="button"
                className={
                    className +
                    ' overflow-hidden rounded-ctl bg-hover outline-accent focus-visible:outline-2'
                }
                aria-label={'Preview ' + asset.name}
                onClick={() => open(asset)}
            >
                <ProjectImage
                    src={asset.previewUrl ?? asset.url}
                    blurhash={asset.blurhash ?? undefined}
                    sizes={asset.sizes ?? undefined}
                    alt=""
                    className="h-full w-full"
                    imgClassName="object-cover"
                />
            </button>
        );
    }
    const header = (key: Sort, name: string) => (
        <th
            scope="col"
            className="px-4 py-2.5 text-left font-medium text-text-2"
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

    return (
        <>
            <PageHead
                title="Shared media"
                description="Images, video and fonts that every project can use."
                actions={upload(
                    <Button>
                        <UploadSimpleIcon /> Upload
                    </Button>
                )}
            />
            {!hydrated ? (
                <SkeletonRows rows={6} />
            ) : (
                <>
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
                    <p className="text-ui text-text-2" aria-live="polite">
                        {shown.length} {kind === 'font' ? 'fonts' : 'files'}
                        {term ? ' match “' + search.trim() + '”' : ''}
                    </p>
                    {shown.length === 0 ? (
                        <EmptyState
                            icon={
                                term
                                    ? MagnifyingGlassIcon
                                    : kind === 'font'
                                      ? FileTextIcon
                                      : ImageIcon
                            }
                            title={
                                term
                                    ? 'Nothing matches'
                                    : kind === 'font'
                                      ? 'No shared fonts yet'
                                      : 'No shared media yet'
                            }
                            body={
                                term
                                    ? 'Try another name or clear the search.'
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
                                <li key={asset.id} className="flex min-w-0 flex-col gap-2">
                                    {thumb(asset, 'aspect-square w-full')}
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
                            <table className="w-full text-body">
                                <thead className="border-b border-line bg-panel text-ui">
                                    <tr>
                                        <th scope="col" className="w-14 px-4 py-2.5">
                                            <span className="sr-only">Preview</span>
                                        </th>
                                        {header('name', 'Name')}
                                        {header('size', 'Size')}
                                        {header('createdAt', 'Date added')}
                                        <th scope="col" className="w-14 px-4 py-2.5">
                                            <span className="sr-only">Actions</span>
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {shown.map((asset) => (
                                        <tr
                                            key={asset.id}
                                            className="border-b border-line last:border-b-0 hover:bg-hover"
                                        >
                                            <td className="px-4 py-2">
                                                {thumb(
                                                    asset,
                                                    view === 'list-preview' ? 'size-16' : 'size-8'
                                                )}
                                            </td>
                                            <td className="px-4 py-2">
                                                <div className="font-medium wrap-anywhere">
                                                    {asset.name}
                                                </div>
                                                <div className="mt-0.5 flex items-center gap-1 text-ui text-text-2">
                                                    <TypeIcon asset={asset} />
                                                    {typeOf(asset)}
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
                </>
            )}
            <AssetPreviewPortal preview={preview} onClose={() => setPreview(null)} />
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
