import { basename, extname } from 'path';

import type { PublicDoc } from '@repo/db/collections';
import type { AssetDocument, JsonValue } from '@repo/db/documents';
import { createFileRoute } from '@tanstack/react-router';
import { createServerOnlyFn } from '@tanstack/react-start';

import { ASSET_MIME_TYPES } from '~/lib/assetMime';
import { assetReader, parseByteRange } from '~/lib/assetStorage';
import { ASSET_DIR } from '~/lib/serverVariables';
import { logAuditDenied, logAuditFailure } from '~/server/audit';
import { dbCol } from '~/server/collections';
import { authorizeAssetRead, resolveAssetAuthContext } from '~/server/projectAuthz';
import { getClientIpFromHeaders } from '~/server/rateLimit';
import type { AuthContext } from '~/server/requestAuthContext';

const lastNotFoundAuditSeen = new Map<string, number>();

function shouldAuditNotFound(key: string, now: number): boolean {
    const last = lastNotFoundAuditSeen.get(key) ?? 0;
    if (now - last < 60_000) return false;
    lastNotFoundAuditSeen.set(key, now);
    if (lastNotFoundAuditSeen.size > 5_000) {
        for (const [k, ts] of lastNotFoundAuditSeen) {
            if (now - ts >= 60_000) lastNotFoundAuditSeen.delete(k);
        }
    }
    return true;
}

let notFoundAuditCount = 0;
let notFoundAuditResetAt = Date.now() + 60_000;
const MAX_NOT_FOUND_AUDITS_PER_MINUTE = 20;

function shouldAuditNotFoundGlobal(now: number): boolean {
    if (now > notFoundAuditResetAt) {
        notFoundAuditCount = 0;
        notFoundAuditResetAt = now + 60_000;
    }
    if (notFoundAuditCount >= MAX_NOT_FOUND_AUDITS_PER_MINUTE) {
        return false;
    }
    notFoundAuditCount++;
    return true;
}

export function createAssetNotFoundResponse(input: {
    reasonCode: string;
    statusMessage?: string;
}): Response {
    const headers =
        process.env.NODE_ENV === 'development'
            ? {
                  'X-Dev-Reason-Code': input.reasonCode,
                  'X-Dev-Status-Message': input.statusMessage ?? input.reasonCode
              }
            : undefined;

    return new Response('Not Found', { status: 404, headers });
}

async function logAssetDenied(input: {
    request: Request;
    authContext: AuthContext;
    reasonCode: string;
    projectId?: string | null;
    resourceId?: string | null;
    details?: Record<string, JsonValue>;
    statusMessage?: string;
}) {
    await logAuditDenied({
        action: 'ASSET_READ_DENIED',
        projectId: input.projectId ?? null,
        resourceType: 'asset',
        resourceId: input.resourceId ?? null,
        reasonCode: input.reasonCode,
        statusMessage: input.statusMessage,
        authContext: input.authContext,
        ...(input.details ? { changes: input.details } : {}),
        executionContext: {
            surface: 'http',
            operation: 'GET /api/assets/$uri',
            request: input.request
        }
    });
}

async function logAssetNotFound(input: {
    request: Request;
    authContext: AuthContext;
    reasonCode: string;
    projectId?: string | null;
    resourceId?: string | null;
    details?: Record<string, JsonValue>;
    statusMessage?: string;
}) {
    const ip = getClientIpFromHeaders(input.request.headers);
    const now = Date.now();
    const key = `${ip}:${input.resourceId ?? 'unknown'}`;
    if (!shouldAuditNotFound(key, now) || !shouldAuditNotFoundGlobal(now)) {
        return;
    }

    await logAuditFailure({
        action: 'ASSET_READ_NOT_FOUND',
        projectId: input.projectId ?? null,
        resourceType: 'asset',
        resourceId: input.resourceId ?? null,
        reasonCode: input.reasonCode,
        statusMessage: input.statusMessage,
        authContext: input.authContext,
        ...(input.details ? { changes: input.details } : {}),
        executionContext: {
            surface: 'http',
            operation: 'GET /api/assets/$uri',
            request: input.request
        }
    });
}

async function logAssetDeniedResponse(
    input: Parameters<typeof logAssetDenied>[0]
): Promise<Response> {
    await logAssetDenied(input);
    return createAssetNotFoundResponse({
        reasonCode: input.reasonCode,
        statusMessage: input.statusMessage
    });
}

async function logAssetNotFoundResponse(
    input: Parameters<typeof logAssetNotFound>[0]
): Promise<Response> {
    await logAssetNotFound(input);
    return createAssetNotFoundResponse({
        reasonCode: input.reasonCode,
        statusMessage: input.statusMessage
    });
}

function parseVariantFilename(filename: string): { baseId: string; requested: number } | null {
    const m = filename.match(/^(.*)_([0-9]+)\.webp$/i);
    if (!m) return null;
    const requested = parseInt(m[2], 10);
    if (!Number.isFinite(requested) || requested <= 0) return null;
    return { baseId: m[1], requested };
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function chooseVariantFallbackFilename(
    requestedFilename: string,
    assetMeta: PublicDoc<AssetDocument>
) {
    const parsed = parseVariantFilename(requestedFilename);
    if (!parsed) return null;

    const { baseId, requested } = parsed;

    const sizes = Array.from(
        new Set(
            (Array.isArray(assetMeta.sizes) ? assetMeta.sizes : [])
                .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0)
                .map((n) => Math.round(n))
        )
    ).sort((a, b) => a - b);

    const smallerOrEqualDesc = sizes.filter((s) => s <= requested).sort((a, b) => b - a);
    const largerAsc = sizes.filter((s) => s > requested).sort((a, b) => a - b);
    const candidateSizes = [...smallerOrEqualDesc, ...largerAsc];

    for (const size of candidateSizes) {
        const candidate = `${baseId}_${size}.webp`;
        if (candidate === requestedFilename) continue;
        const sizeBytes = await assetReader(ASSET_DIR).size(candidate);
        if (sizeBytes !== null) return { name: candidate, size: sizeBytes };
    }

    const baseOriginal = assetMeta.previewUrl || assetMeta.url || null;
    if (!baseOriginal) return null;
    return { name: baseOriginal, size: await assetReader(ASSET_DIR).size(baseOriginal) };
}

async function getAssetRecordForFilename(
    filename: string
): Promise<PublicDoc<AssetDocument> | null> {
    const exact = await dbCol.assets.findOne({
        $or: [{ url: filename }, { previewUrl: filename }]
    });
    if (exact) return exact;

    const parsed = parseVariantFilename(filename);
    if (!parsed) return null;
    const escapedBase = escapeRegex(parsed.baseId);
    // Case-sensitive anchored prefixes use the URL indexes on generated names.
    const prefix = new RegExp('^' + escapedBase + '\\.[^.]+$');
    const match = await dbCol.assets.findOne({ $or: [{ url: prefix }, { previewUrl: prefix }] });
    if (match) return match;
    // Keep legacy case-insensitive matches as a last resort.
    return dbCol.assets.findOne({
        $or: [
            { url: { $regex: `^${escapedBase}\\.[^.]+$`, $options: 'i' } },
            { previewUrl: { $regex: `^${escapedBase}\\.[^.]+$`, $options: 'i' } }
        ]
    });
}

const getResponse = createServerOnlyFn(
    async ({
        uri,
        assetRecord,
        range,
        ifNoneMatch,
        request,
        authContext,
        projectId,
        resourceId,
        cacheControl
    }: {
        uri: string;
        assetRecord: PublicDoc<AssetDocument>;
        range: string | null;
        ifNoneMatch: string | null;
        request: Request;
        authContext: AuthContext;
        projectId: string | null;
        resourceId: string | null;
        cacheControl: string;
    }) => {
        const requestedFilename = basename(decodeURIComponent(uri));
        let resolvedFilename = requestedFilename;
        try {
            const reader = assetReader(ASSET_DIR);
            let fileSize = await reader.size(requestedFilename);
            if (fileSize === null) {
                const fallback = await chooseVariantFallbackFilename(
                    requestedFilename,
                    assetRecord
                );
                if (fallback) {
                    resolvedFilename = fallback.name;
                    fileSize = fallback.size;
                }
            }
            if (fileSize === null)
                return logAssetNotFoundResponse({
                    request,
                    authContext,
                    reasonCode: 'ASSET_FILE_NOT_FOUND',
                    projectId,
                    resourceId: resourceId ?? requestedFilename,
                    statusMessage: 'Asset File Not Found'
                });

            // The upload endpoint guarantees unique filename so we use it as ETag
            const etag = `"${resolvedFilename}"`;

            // If the browser already has this exact file, short circuit here
            if (ifNoneMatch === etag) {
                return new Response(null, {
                    status: 304,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        ETag: etag,
                        Vary: 'Cookie, Authorization',
                        'Cache-Control': cacheControl
                    }
                });
            }

            const ext = extname(resolvedFilename).toLowerCase();
            const contentType = ASSET_MIME_TYPES[ext] || 'application/octet-stream';

            const isSvg = ext === '.svg' || contentType === 'image/svg+xml';

            // Revalidate after membership, visibility or publication changes.
            const baseHeaders: Record<string, string> = {
                'Access-Control-Allow-Origin': '*',
                'Content-Type': contentType,
                ETag: etag,
                Vary: 'Cookie, Authorization',
                'Cache-Control': cacheControl,
                'Accept-Ranges': 'bytes',
                'X-Content-Type-Options': 'nosniff',
                ...(ext === '.bin' ? { 'Content-Disposition': 'attachment' } : {}),
                ...(isSvg
                    ? {
                          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
                      }
                    : {})
            };

            // If the client asks only for a range we optimise here
            if (range) {
                const interval = parseByteRange(range, fileSize);
                if (!interval) {
                    return new Response('Requested range not satisfiable', {
                        status: 416,
                        headers: { 'Content-Range': `bytes */${fileSize}` }
                    });
                }

                const { start, end } = interval;
                const chunkSize = end - start + 1;
                return new Response(
                    await reader.stream(resolvedFilename, interval, request.signal),
                    {
                        status: 206,
                        headers: {
                            ...baseHeaders,
                            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
                            'Content-Length': chunkSize.toString()
                        }
                    }
                );
            }

            return new Response(await reader.stream(resolvedFilename, undefined, request.signal), {
                status: 200,
                headers: {
                    ...baseHeaders,
                    'Content-Length': fileSize.toString()
                }
            });
        } catch {
            return new Response('Asset temporarily unavailable', {
                status: 503,
                headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' }
            });
        }
    }
);

export const Route = createFileRoute('/api/assets/$uri')({
    server: {
        handlers: {
            GET: async ({ request, params, context }) => {
                const { uri } = params ?? {};
                const authContext = await resolveAssetAuthContext(request, context);
                if (typeof uri !== 'string' || uri.length === 0) {
                    return logAssetNotFoundResponse({
                        request,
                        authContext,
                        reasonCode: 'INVALID_ASSET_URI'
                    });
                }
                const requestedFilename = basename(decodeURIComponent(uri));

                const assetRecord = await getAssetRecordForFilename(requestedFilename);
                if (!assetRecord) {
                    return logAssetNotFoundResponse({
                        request,
                        authContext,
                        reasonCode: 'ASSET_RECORD_NOT_FOUND',
                        resourceId: requestedFilename,
                        statusMessage: 'Asset Not Found'
                    });
                }

                const preview = assetRecord.previewUrl;
                const isPreview =
                    preview &&
                    (requestedFilename === preview ||
                        parseVariantFilename(requestedFilename)?.baseId ===
                            preview.slice(0, -extname(preview).length));
                const access = await authorizeAssetRead(
                    assetRecord,
                    authContext,
                    isPreview ? 'preview' : 'file'
                );
                if (!access.allowed) {
                    const denied = access.missing
                        ? logAssetNotFoundResponse
                        : logAssetDeniedResponse;
                    return denied({
                        request,
                        authContext,
                        reasonCode: access.reason,
                        statusMessage: access.statusMessage,
                        projectId: access.projectId,
                        resourceId: requestedFilename,
                        ...(access.details ? { details: access.details } : {})
                    });
                }
                const projectId = access.projectId;
                const cacheControl = access.public
                    ? 'public, max-age=0, must-revalidate'
                    : 'private, no-cache';

                const range = request.headers.get('range');
                const ifNoneMatch = request.headers.get('if-none-match');

                return getResponse({
                    uri,
                    assetRecord,
                    range,
                    ifNoneMatch,
                    request,
                    authContext,
                    projectId,
                    resourceId: requestedFilename,
                    cacheControl
                });
            }
        }
    }
});
