import { extname } from 'node:path';

import type { AssetDocument } from '@repo/db/documents';
import sharp from 'sharp';

import { ASSET_MIME_TYPES } from '~/lib/assetMime';
import { assetReader } from '~/lib/assetStorage';
import { isImageTileInBounds } from '~/lib/mediaUtils';
import { ASSET_DIR } from '~/lib/serverVariables';
import { imageTileBytes } from '~/server/imageTileBytes';

import { digest, WorkspaceError, type Repository } from './store';

type Upload = Omit<AssetDocument, '_id'>;
type Reader = ReturnType<typeof assetReader>;
const blockSize = 1024 * 1024;
const missing = () => new WorkspaceError('Unknown library asset or variant', 404);
const changed = () => new WorkspaceError('The selected media version is unavailable', 409);
const mime = (name: string) =>
    ASSET_MIME_TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream';
const variantName = (name: string, width: number) =>
    name.slice(0, -extname(name).length) + '_' + width + '.webp';

// Index bytes after processing. Only hashes enter the workspace, never the upload.
// A damaged or replaced file must not silently change an old release.
async function indexFile(reader: Reader, file: string, signal?: AbortSignal) {
    const size = await reader.size(file);
    if (!size) throw changed();
    const hashes: string[] = [];
    const block = Buffer.allocUnsafe(blockSize);
    let used = 0,
        total = 0;
    let width: number | undefined, height: number | undefined;
    const mimeType = mime(file);
    async function finish() {
        const bytes = block.subarray(0, used);
        hashes.push(digest(bytes));
        if (hashes.length === 1 && mimeType.startsWith('image/') && mimeType !== 'image/svg+xml') {
            const meta = await sharp(bytes)
                .metadata()
                .catch(() => undefined);
            width = meta?.autoOrient?.width ?? meta?.width;
            height = meta?.autoOrient?.height ?? meta?.height;
        }
        used = 0;
    }
    const stream = (await reader.stream(file, undefined, signal)).getReader();
    try {
        for (;;) {
            signal?.throwIfAborted();
            const { done, value: chunk } = await stream.read();
            if (done) break;
            for (let pos = 0; pos < chunk.length;) {
                const n = Math.min(blockSize - used, chunk.length - pos);
                block.set(chunk.subarray(pos, pos + n), used);
                used += n;
                pos += n;
                total += n;
                if (used === blockSize) await finish();
            }
        }
    } finally {
        await stream.cancel();
    }
    if (used) await finish();
    if (total !== size) throw changed();
    return { file, hashes, info: { size, mimeType, width, height } };
}

export async function indexUpload(upload: Upload, reader: Reader, signal?: AbortSignal) {
    if (
        upload.hidden ||
        upload.deletedAt ||
        upload.public ||
        (upload.deepZoom && upload.deepZoom.status !== 'ready')
    )
        throw changed();
    const original = await indexFile(reader, upload.url, signal);
    const poster =
        upload.previewUrl && upload.previewUrl !== upload.url
            ? await indexFile(reader, upload.previewUrl, signal)
            : undefined;
    const variants: (typeof original)[] = [];
    if (
        (original.info.mimeType.startsWith('image/') || poster) &&
        !upload.deepZoom &&
        original.info.mimeType !== 'image/svg+xml'
    ) {
        for (const width of [...new Set(upload.sizes ?? [])].sort((a, b) => a - b)) {
            if (!Number.isSafeInteger(width) || width <= 0) throw changed();
            const item =
                original.info.mimeType === 'image/webp' && original.info.width === width
                    ? original
                    : await indexFile(reader, variantName(upload.url, width), signal);
            if (!item.info.width || !item.info.height) throw changed();
            if (!variants.some((v) => v.info.width === item.info.width)) variants.push(item);
        }
    }
    const zoom = upload.deepZoom?.status === 'ready' ? upload.deepZoom : undefined;
    const snapshot = {
        id: upload.id,
        name: upload.name,
        duration: upload.duration,
        blurhash: upload.blurhash ?? undefined,
        original,
        poster,
        variants,
        zoom
    };
    return { ...snapshot, version: digest(JSON.stringify(snapshot)) };
}
type Snapshot = Awaited<ReturnType<typeof indexUpload>>;
export type LibraryIndex = Record<
    string,
    { id: string; version: string; index: string; name: string }
>;
export async function indexLibrary(repo: Repository, bindings: Record<string, string>) {
    const { dbCol } = await import('~/server/collections');
    const library: LibraryIndex = {};
    const done = new Map<string, LibraryIndex[string]>();
    for (const path of Object.keys(bindings).sort()) {
        const id = bindings[path];
        let record = done.get(id);
        if (!record) {
            const row = await dbCol.assets.findById(id);
            if (!row || row.projectId !== repo.id || row.deletedAt || row.public || row.hidden)
                throw new WorkspaceError('Choose a project upload for ' + path, 409);
            if (!row.mediaIndex || row.mediaProcessing || row.mediaFailed)
                throw new WorkspaceError(
                    'Media indexing is incomplete for ' +
                        path +
                        '. Wait for processing to finish and retry.',
                    409
                );
            const { version, index } = row.mediaIndex;
            const manifest = JSON.parse((await repo.read(index)).toString()) as Snapshot;
            if (manifest.id !== id || manifest.version !== version) throw changed();
            record = { id, version, index, name: row.name };
            done.set(id, record);
        }
        library[path] = record;
    }
    return library;
}
export function describeUpload(s: Snapshot) {
    return {
        ...s.original.info,
        source: 'library',
        partSize: blockSize,
        id: s.id,
        name: s.name,
        duration: s.duration,
        version: s.version,
        blurhash: s.blurhash,
        ...(s.zoom
            ? {
                  width: s.zoom.width,
                  height: s.zoom.height,
                  tiles: {
                      tileSize: s.zoom.tiles.tileSize,
                      maxZoom: s.zoom.tiles.maxZoom,
                      format: s.zoom.tiles.format
                  }
              }
            : {}),
        variants: s.poster ? [] : s.variants.map((v) => v.info),
        poster: s.poster ? { ...s.poster.info, variants: s.variants.map((v) => v.info) } : undefined
    };
}
type Part = {
    x?: number;
    y?: number;
    z?: number;
    prefetch?: boolean;
    path: string;
    version?: string;
    index?: number;
    variant?: number | 'poster';
};
export async function readUploadPart(reader: Reader, s: Snapshot, upload: Upload, input: Part) {
    const { index, variant, version } = input;
    if (index === undefined || !Number.isSafeInteger(index) || index < 0 || version !== s.version)
        throw changed();
    const selected =
        variant === undefined
            ? s.original
            : variant === 'poster'
              ? s.poster
              : s.variants.find((v) => v.info.width === variant);
    if (!selected || !selected.hashes[index]) throw missing();
    // Never accept an arbitrary storage key from a preview, including a
    // workspace object supplied in place of a build.
    const file = selected.file;
    if (
        file !== upload.url &&
        file !== upload.previewUrl &&
        !(upload.sizes ?? []).some((width) => variantName(upload.url, width) === file)
    )
        throw missing();
    const start = index * blockSize;
    const body = await reader.stream(file, {
        start,
        end: Math.min(start + blockSize, selected.info.size) - 1
    });
    const bytes = Buffer.from(await new Response(body).arrayBuffer());
    if (digest(bytes) !== selected.hashes[index]) throw changed();
    return { data: bytes.toString('base64'), more: index + 1 < selected.hashes.length };
}

export async function libraryCall(
    repo: Repository,
    library: LibraryIndex | undefined,
    name: string,
    input: Part
) {
    const path = input?.path;
    if (
        !library ||
        typeof path !== 'string' ||
        !path.startsWith('library/') ||
        !Object.hasOwn(library, path)
    )
        throw missing();
    const record = library[path];
    const s = JSON.parse((await repo.read(record.index)).toString()) as Snapshot;
    if (s.id !== record.id || s.version !== record.version) throw changed();
    if (name === '#assetInfo') return { ...describeUpload(s), name: record.name };
    if (name !== '#assetTile' && name !== '#assetPart') throw missing();
    const { dbCol } = await import('~/server/collections');
    const row = await dbCol.assets.findById(s.id);
    if (!row || row.projectId !== repo.id || row.public || row.hidden) throw missing();
    if (name === '#assetTile') {
        const { x, y, z } = input;
        if (input.version !== s.version) throw changed();
        if (
            !s.zoom ||
            row.deepZoom?.status !== 'ready' ||
            x === undefined ||
            y === undefined ||
            z === undefined
        )
            throw missing();
        const tile = { sourceId: s.zoom.tiles.sourceId, x, y, z };
        if (!isImageTileInBounds(s.zoom, tile) || !isImageTileInBounds(row.deepZoom, tile))
            throw missing();
        try {
            const bytes = await imageTileBytes(
                tile,
                input.prefetch === true ? 'prefetch' : 'visible'
            );
            return { data: Buffer.from(bytes).toString('base64') };
        } catch {
            throw new WorkspaceError('Tile temporarily unavailable', 503);
        }
    }
    return readUploadPart(assetReader(ASSET_DIR), s, row, input);
}
