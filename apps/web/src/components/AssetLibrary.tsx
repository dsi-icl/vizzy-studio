import {
    CaretDownIcon,
    CheckIcon,
    DownloadIcon,
    EyeIcon,
    FolderIcon,
    ImageIcon,
    TrashIcon,
    UploadSimpleIcon
} from '@phosphor-icons/react';
import { inFolder } from '@repo/db/media-folders';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogTitle
} from '@repo/ui/components/dialog';
import { ProjectImage } from '@repo/ui/components/project-image';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';

import { assetForUrl, useMediaReveal } from '~/lib/mediaReveal';
import {
    assetPickerFilename,
    assetPreviewFilename,
    assetProcessingLabel,
    canPlaceAsset,
    toLibraryAsset,
    type AssetLibraryAsset,
    isFontAsset
} from '~/lib/mediaUtils';
import { $deleteAsset } from '~/server/projects.fns';
import {
    projectAssetsQueryOptions,
    projectPickerSelectedAssetsQueryOptions
} from '~/server/projects.queries';

import { AssetPreviewPortal, downloadAsset, isVideoAsset } from './AssetPreviewOverlay';
import { FolderList, MoveToFolderDialog, folderLabel, useMediaFolders } from './media/MediaFolders';
import { UploadDialog } from './UploadDialog';

interface AssetLibraryProps {
    projectId: string;
    mode?: 'editor' | 'picker';
    pickerFilter?: 'image' | 'video' | 'media';
    /** In the picker: offer Upload too, as Replace… does (decision 86). */
    pickerUpload?: boolean;
    selectedAssetUrls?: string[];
    includeSelectedSoftDeletedInPicker?: boolean;
    onSelectAsset?: (asset: AssetLibraryAsset) => void;
    onDeleteAsset?: (asset: AssetLibraryAsset) => Promise<void> | void;
}

export type { AssetLibraryAsset } from '~/lib/mediaUtils';

const ASSET_DRAG_MIME = 'application/x-vizzy-asset';

export function getAssetDragMimeType() {
    return ASSET_DRAG_MIME;
}

export function AssetLibrary({
    projectId,
    mode = 'editor',
    pickerFilter = 'media',
    pickerUpload = false,
    selectedAssetUrls = [],
    includeSelectedSoftDeletedInPicker = false,
    onSelectAsset,
    onDeleteAsset
}: AssetLibraryProps) {
    const isPicker = mode === 'picker';
    const normalizeAssetUrl = (url: string) => url.replace(/^\/api\/assets\//, '');
    const { data: assets = [] } = useQuery(projectAssetsQueryOptions(projectId));
    const manager = useMediaFolders(projectId, projectAssetsQueryOptions(projectId).queryKey);
    const [folder, setFolder] = useState<string | null>(null);
    const [showFolders, setShowFolders] = useState(false);
    const [moving, setMoving] = useState<{ id: string; name: string; folder?: string } | null>(
        null
    );
    const place = isPicker || (folder && !manager.folders.includes(folder)) ? null : folder;

    // The selection's name tag asks to show a file: open its folder, then scroll to it, focus it
    // and mark it for a moment.
    const revealRequest = useMediaReveal((s) => s.request);
    const [revealed, setRevealed] = useState<{ asset: string; request: number }>();
    const shown = useRef(0);
    useEffect(() => {
        if (isPicker || !revealRequest || shown.current === revealRequest.id) return;
        const asset = assetForUrl(assets, revealRequest.url, revealRequest.name);
        if (!asset) return;
        shown.current = revealRequest.id;
        setShowFolders(false);
        setFolder(asset.projectId === projectId && !asset.public ? (asset.folder ?? '') : null);
        setRevealed({ asset: asset.id, request: revealRequest.id });
    }, [assets, isPicker, projectId, revealRequest]);
    useEffect(() => {
        if (!revealed) return;
        const tile = document.querySelector<HTMLElement>(
            `[data-asset-id="${CSS.escape(revealed.asset)}"]`
        );
        tile?.scrollIntoView({ block: 'nearest' });
        tile?.focus({ preventScroll: true });
        const timer = setTimeout(() => setRevealed(undefined), 1600);
        return () => clearTimeout(timer);
    }, [revealed]);
    const folderOf = useMemo(
        () => new Map(assets.map((asset) => [asset.id, asset.folder ?? ''])),
        [assets]
    );
    const normalizedSelectedUrls = useMemo(
        () =>
            Array.from(
                new Set(selectedAssetUrls.map((url) => url.replace(/^\/api\/assets\//, '')))
            ),
        [selectedAssetUrls]
    );
    const { data: selectedFallbackAssets = [] } = useQuery({
        ...projectPickerSelectedAssetsQueryOptions(projectId, normalizedSelectedUrls),
        enabled: isPicker && includeSelectedSoftDeletedInPicker && normalizedSelectedUrls.length > 0
    });
    const sortedAssets = useMemo(() => {
        const media: typeof assets = [];
        const fonts: typeof assets = [];
        for (const asset of assets) {
            if (
                place !== null &&
                !(
                    !asset.public &&
                    asset.projectId === projectId &&
                    (place ? inFolder(asset.folder, place) : !asset.folder)
                )
            )
                continue;
            if (isFontAsset(asset)) fonts.push(asset);
            else media.push(asset);
        }
        const sorted = [...media, ...fonts].map(toLibraryAsset);
        if (!isPicker) return sorted;
        const filteredSorted =
            pickerFilter === 'media'
                ? sorted.filter((asset) => !isFontAsset(asset))
                : sorted.filter(
                      (asset) =>
                          !isFontAsset(asset) &&
                          asset.mimeType !== 'application/octet-stream' &&
                          isVideoAsset(asset as { name: string; mimeType?: string }) ===
                              (pickerFilter === 'video')
                  );

        if (!includeSelectedSoftDeletedInPicker || normalizedSelectedUrls.length === 0) {
            return filteredSorted;
        }

        const mergedByUrl = new Map(
            filteredSorted.map(
                (asset) => [normalizeAssetUrl(assetPickerFilename(asset)), asset] as const
            )
        );
        const fallbackByUrl = new Map(
            selectedFallbackAssets.map((asset) => [
                normalizeAssetUrl(assetPickerFilename(toLibraryAsset(asset))),
                toLibraryAsset(asset)
            ])
        );
        for (const selectedUrl of normalizedSelectedUrls) {
            if (mergedByUrl.has(selectedUrl)) continue;
            const fallback = fallbackByUrl.get(selectedUrl);
            if (fallback) {
                mergedByUrl.set(selectedUrl, fallback);
                continue;
            }
            mergedByUrl.set(selectedUrl, {
                id: `missing:${selectedUrl}`,
                name: selectedUrl,
                url: selectedUrl,
                public: false,
                mimeType: undefined,
                blurhash: undefined,
                sizes: undefined,
                previewUrl: undefined
            });
        }

        return Array.from(mergedByUrl.values());
    }, [
        assets,
        place,
        projectId,
        includeSelectedSoftDeletedInPicker,
        isPicker,
        normalizedSelectedUrls,
        pickerFilter,
        selectedFallbackAssets
    ]);
    const queryClient = useQueryClient();
    const [deleteTarget, setDeleteTarget] = useState<{
        id: string;
        name: string;
        asset: AssetLibraryAsset;
    } | null>(null);
    const [preview, setPreview] = useState<{
        src: string;
        name: string;
        isVideo: boolean;
        blurhash?: string;
        sizes?: number[];
    } | null>(null);

    const deleteAssetMutation = useMutation({
        mutationFn: async (asset: AssetLibraryAsset) => {
            if (onDeleteAsset) {
                await onDeleteAsset(asset);
                return;
            }
            await $deleteAsset({ data: { id: asset.id } });
        },
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: projectAssetsQueryOptions(projectId).queryKey
            });
            toast.success('Asset deleted');
            setDeleteTarget(null);
        },
        onError: (e) => toast.error(e.message)
    });

    const handleDeleteClick = useCallback((asset: AssetLibraryAsset) => {
        setDeleteTarget({ id: asset.id, name: asset.name, asset });
    }, []);

    const handleUploadComplete = useCallback(() => {
        queryClient.invalidateQueries({
            queryKey: projectAssetsQueryOptions(projectId).queryKey
        });
    }, [projectId, queryClient]);

    const handleAssetDragStart = (e: DragEvent<HTMLDivElement>, asset: AssetLibraryAsset) => {
        if (!canPlaceAsset(asset, { allowProcessing: true })) {
            e.preventDefault();
            return;
        }
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData(ASSET_DRAG_MIME, JSON.stringify(asset));
        // Fallback for environments that strip custom MIME types.
        e.dataTransfer.setData('text/plain', asset.url);
    };

    const uploadTrigger = (
        <button className="group relative flex aspect-square w-full max-w-25 cursor-pointer flex-col justify-center overflow-hidden rounded-md border border-border bg-background text-center align-middle transition-colors hover:border-primary">
            <UploadSimpleIcon size={16} className="w-full" />
            <span className="text-xs">Upload</span>
        </button>
    );

    const emptyTrigger = (
        <button className="flex flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border p-4 text-muted-foreground transition-colors hover:border-primary hover:text-primary">
            <UploadSimpleIcon size={24} />
            <span className="text-xs">Drop files or click to upload</span>
        </button>
    );

    return (
        <div className="flex h-full flex-col overflow-hidden bg-muted/30">
            <div className="flex flex-1 flex-col overflow-y-auto p-2">
                {!isPicker ? (
                    <div className="mb-2 flex flex-col gap-1">
                        <Button
                            variant="ghost"
                            className="justify-start"
                            aria-expanded={showFolders}
                            onClick={() => setShowFolders((on) => !on)}
                        >
                            <FolderIcon aria-hidden />
                            <span className="min-w-0 flex-1 truncate text-left">
                                {place === null ? 'All media' : folderLabel(place)}
                            </span>
                            <CaretDownIcon
                                aria-hidden
                                className={showFolders ? 'rotate-180' : undefined}
                            />
                        </Button>
                        {showFolders ? (
                            <FolderList
                                manager={manager}
                                current={place}
                                onChange={setFolder}
                                manage
                                className="rounded-box border border-line p-1"
                            />
                        ) : null}
                    </div>
                ) : null}
                {sortedAssets.length === 0 &&
                    (isPicker ? (
                        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
                            No assets available
                        </div>
                    ) : (
                        <UploadDialog
                            projectId={projectId}
                            trigger={emptyTrigger}
                            onUploadComplete={handleUploadComplete}
                            folders={manager}
                            folder={place ?? ''}
                        />
                    ))}

                {sortedAssets.length > 0 && (
                    <>
                        <div
                            className="grid gap-1.5"
                            style={{
                                gridTemplateColumns: 'repeat(auto-fill, minmax(80px, 1fr))'
                            }}
                        >
                            {!isPicker || pickerUpload ? (
                                <UploadDialog
                                    key={'upload-dialog'}
                                    projectId={projectId}
                                    trigger={uploadTrigger}
                                    onUploadComplete={handleUploadComplete}
                                    folders={manager}
                                    folder={place ?? ''}
                                />
                            ) : null}
                            {sortedAssets.map((asset, idx) => {
                                const isVideo =
                                    asset.mimeType?.startsWith('video/') ||
                                    /\.(mp4|mov|webm|avi|mkv)$/i.test(asset.name);
                                const isData = asset.mimeType === 'application/octet-stream';
                                const isFont = isFontAsset(asset);
                                const canPlace = canPlaceAsset(asset, {
                                    allowProcessing: !isPicker
                                });
                                const processingLabel = assetProcessingLabel(asset);
                                const previewFilename =
                                    asset.mediaProcessing || asset.mediaFailed
                                        ? undefined
                                        : assetPreviewFilename(asset);
                                const isSelected =
                                    isPicker &&
                                    selectedAssetUrls
                                        .map(normalizeAssetUrl)
                                        .includes(normalizeAssetUrl(assetPickerFilename(asset)));
                                const thumbIdentifier =
                                    asset.mediaProcessing || asset.mediaFailed
                                        ? undefined
                                        : isVideo
                                          ? (asset.previewUrl ?? asset.url)
                                          : previewFilename;

                                const cardContent = (
                                    <>
                                        {isFont || isData ? (
                                            <div className="flex aspect-square flex-col items-center justify-center gap-1 bg-muted text-muted-foreground [--checker-size:10px]">
                                                <span className="rounded bg-background px-1.5 py-0.5 text-[9px] font-semibold tracking-wide">
                                                    {isData ? 'DATA' : 'WOFF2'}
                                                </span>
                                                <span className="max-w-[90%] truncate text-[10px]">
                                                    {asset.name.replace(/\.woff2$/i, '')}
                                                </span>
                                            </div>
                                        ) : thumbIdentifier ? (
                                            <ProjectImage
                                                src={thumbIdentifier}
                                                blurhash={asset.blurhash}
                                                sizes={asset.sizes}
                                                forceOriginal={Boolean(asset.deepZoom)}
                                                alt={asset.name}
                                                className="aspect-square w-full [--checker-size:10px]"
                                                imgClassName="object-cover"
                                            />
                                        ) : (
                                            <div className="flex aspect-square items-center justify-center bg-muted">
                                                <ImageIcon
                                                    size={24}
                                                    className="text-muted-foreground"
                                                />
                                            </div>
                                        )}
                                        {processingLabel ? (
                                            <output className="absolute inset-x-0 bottom-0 z-20 bg-black/75 px-1 py-1 text-center text-[10px] text-white">
                                                {processingLabel}
                                            </output>
                                        ) : null}
                                        <div className="absolute inset-x-0 bottom-0 z-20 bg-linear-to-t from-black/60 to-transparent px-1 pt-3 pb-0.5 opacity-0 transition-opacity group-hover:opacity-100 touch-only:opacity-100 last-touch:opacity-100">
                                            <span className="block truncate text-[10px] text-white">
                                                {asset.name}
                                            </span>
                                        </div>
                                        {isPicker ? (
                                            isSelected ? (
                                                <span className="absolute top-0.5 right-0.5 z-20 rounded-full bg-primary p-1 text-primary-foreground">
                                                    <CheckIcon size={11} />
                                                </span>
                                            ) : null
                                        ) : (
                                            <div className="absolute top-0.5 right-0.5 z-20 flex gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 touch-only:opacity-100 last-touch:opacity-100">
                                                {!isFont && !isData ? (
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (!previewFilename) return;
                                                            setPreview({
                                                                src: `/api/assets/${previewFilename}`,
                                                                name: asset.name,
                                                                isVideo: isVideoAsset(asset),
                                                                blurhash: asset.blurhash,
                                                                sizes: asset.sizes
                                                            });
                                                        }}
                                                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-black/60 text-white hover:bg-black/80"
                                                        title="Preview"
                                                        aria-label={
                                                            'Show ' + asset.name + ' full size'
                                                        }
                                                        disabled={!previewFilename}
                                                    >
                                                        <EyeIcon size={12} />
                                                    </button>
                                                ) : null}
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        downloadAsset(
                                                            `/api/assets/${asset.url}`,
                                                            asset.name
                                                        );
                                                    }}
                                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-black/60 text-white hover:bg-black/80"
                                                    title="Download"
                                                    aria-label={'Download ' + asset.name}
                                                >
                                                    <DownloadIcon size={12} />
                                                </button>
                                                {!asset.public ? (
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setMoving({
                                                                id: asset.id,
                                                                name: asset.name,
                                                                folder: folderOf.get(asset.id)
                                                            });
                                                        }}
                                                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-black/60 text-white hover:bg-black/80"
                                                        title="Move to folder"
                                                        aria-label={
                                                            'Move ' + asset.name + ' to a folder'
                                                        }
                                                    >
                                                        <FolderIcon size={12} />
                                                    </button>
                                                ) : null}
                                                {!asset.public ? (
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleDeleteClick(asset);
                                                        }}
                                                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-black/60 text-white hover:bg-destructive"
                                                        title="Delete asset"
                                                        aria-label={'Delete ' + asset.name}
                                                    >
                                                        <TrashIcon size={12} />
                                                    </button>
                                                ) : null}
                                            </div>
                                        )}
                                    </>
                                );

                                if (isFont || isData) {
                                    return (
                                        <div
                                            key={asset.id}
                                            className="bg-checkerboard group relative max-w-25 cursor-default overflow-hidden rounded-md border border-border bg-background opacity-90"
                                            title={asset.name}
                                            tabIndex={idx}
                                        >
                                            {cardContent}
                                        </div>
                                    );
                                }

                                return (
                                    <div
                                        key={asset.id}
                                        onClick={() => {
                                            if (canPlace || isSelected) onSelectAsset?.(asset);
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.target !== e.currentTarget) return;
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                if (canPlace || isSelected) onSelectAsset?.(asset);
                                            }
                                        }}
                                        className={`bg-checkerboard group relative max-w-25 cursor-pointer overflow-hidden rounded-md border bg-background transition-colors hover:border-primary ${
                                            isSelected
                                                ? 'border-primary ring-2 ring-primary/40'
                                                : revealed?.asset === asset.id
                                                  ? 'border-accent ring-2 ring-accent'
                                                  : 'border-border'
                                        }`}
                                        title={
                                            asset.deepZoom?.status === 'failed'
                                                ? `${asset.name}: ${asset.deepZoom.error}`
                                                : `${asset.name}${processingLabel ? ` — ${processingLabel}` : ''}`
                                        }
                                        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                                        role="button"
                                        data-asset-id={asset.id}
                                        aria-disabled={!canPlace && !isSelected}
                                        tabIndex={idx}
                                        draggable={!isPicker && canPlace}
                                        onDragStart={(e) => {
                                            if (isPicker) return;
                                            handleAssetDragStart(e, asset);
                                        }}
                                    >
                                        {cardContent}
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>

            {!isPicker ? (
                <AssetPreviewPortal preview={preview} onClose={() => setPreview(null)} />
            ) : null}
            {!isPicker ? (
                <MoveToFolderDialog
                    manager={manager}
                    ids={moving ? [moving.id] : null}
                    title={moving?.name ?? ''}
                    current={moving?.folder}
                    onClose={() => setMoving(null)}
                />
            ) : null}

            {!isPicker ? (
                <Dialog
                    open={deleteTarget !== null}
                    onOpenChange={(open) => {
                        if (!open) setDeleteTarget(null);
                    }}
                >
                    <DialogContent className="w-80 p-5">
                        <DialogTitle>Delete asset</DialogTitle>
                        <DialogDescription className="mt-1">
                            Are you sure you want to delete <strong>{deleteTarget?.name}</strong>?
                        </DialogDescription>
                        <div className="mt-4 flex justify-end gap-2">
                            <DialogClose>
                                <Button variant="outline" size="sm">
                                    Cancel
                                </Button>
                            </DialogClose>
                            <Button
                                variant="destructive"
                                size="sm"
                                disabled={deleteAssetMutation.isPending}
                                onClick={() => {
                                    if (deleteTarget) {
                                        deleteAssetMutation.mutate(deleteTarget.asset);
                                    }
                                }}
                            >
                                {deleteAssetMutation.isPending ? 'Deleting...' : 'Delete'}
                            </Button>
                        </div>
                    </DialogContent>
                </Dialog>
            ) : null}
        </div>
    );
}
