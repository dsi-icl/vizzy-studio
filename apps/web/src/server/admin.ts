import { auth } from '@repo/auth/auth';
import { createSmtpTransport } from '@repo/auth/smtp';
import '@tanstack/react-start/server-only';
import { db as roleDb } from '@repo/db';
import { getSmtpConfig, listConfigEntries, setConfigValue } from '@repo/db/config';
import type { AuthContext } from '@repo/db/documents';
import { accountRole, type AccountRole } from '@repo/db/permissions';
import { RolesCollection } from '@repo/db/roles';
import type { CollaboratorRole } from '@repo/db/schema';
import { StageLayout } from '@repo/db/schema';
import { getRequest, setResponseHeader } from '@tanstack/react-start/server';
import { ObjectId } from 'mongodb';

import {
    getBusRuntimeTelemetry,
    hydrateWallNodes,
    notifyControllers,
    peerCounts,
    unbindWall
} from '~/lib/busState';
import { probeActive } from '~/lib/timingProbe';
import type { AuditExecutionContextInput } from '~/server/audit';
import { logAuditSuccess } from '~/server/audit';
import { broadcastGalleryStateSnapshot, releaseBinding } from '~/server/bus/bus.binding';
import { rebootAcrossGateways } from '~/server/bus/bus.control';
import { getCluster } from '~/server/cluster';
import { clusterWallPresence, distinctScreens, wallScreenCounts } from '~/server/cluster/presence';
import { dbCol, collections } from '~/server/collections';
import { adminEnrollDeviceBySignature, adminListDevices } from '~/server/devices';
import { getStageLayoutLimits } from '~/server/projects';

import { presenterOf, stopPresentation, type StopPath, type StopSources } from './presentationStop';

let prevCpuUsage = process.cpuUsage();
let prevCpuAt = process.hrtime.bigint();
let prevBusSample: {
    at: number;
    incomingTotal: number;
    outgoingTotal: number;
} | null = null;

interface AdminAuditContext {
    authContext?: AuthContext | null;
    executionContext?: AuditExecutionContextInput | null;
}

function withAdminAuditContext(auditContext?: AdminAuditContext) {
    return {
        authContext: auditContext?.authContext ?? null,
        executionContext: auditContext?.executionContext ?? null
    };
}

function escapeRegex(input: string): string {
    return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function forwardSetCookieHeaders(result: unknown) {
    const headers =
        result && typeof result === 'object' && 'headers' in (result as Record<string, unknown>)
            ? ((result as { headers?: unknown }).headers ?? null)
            : null;
    const getSetCookie =
        headers &&
        typeof headers === 'object' &&
        typeof (headers as { getSetCookie?: unknown }).getSetCookie === 'function'
            ? ((headers as { getSetCookie: () => string[] }).getSetCookie() ?? [])
            : [];
    if (Array.isArray(getSetCookie) && getSetCookie.length > 0) {
        setResponseHeader('Set-Cookie', getSetCookie);
    }
}

async function resolveUserByBetterAuthId(userId: string) {
    const normalized = userId.trim();
    if (!normalized) return null;
    // Better Auth keeps its id in `_id`: an ObjectId, or a string for accounts it was given ids for.
    let user = await collections.users.findOne(
        { $or: [{ id: normalized }, { _id: normalized as unknown as ObjectId }] },
        { projection: { id: 1, email: 1, role: 1, trustedPublisher: 1 } }
    );
    if (!user && /^[0-9a-f]{24}$/i.test(normalized)) {
        user = await collections.users.findOne(
            { _id: new ObjectId(normalized) },
            { projection: { id: 1, email: 1, role: 1, trustedPublisher: 1 } }
        );
    }
    return user;
}

async function findWallById(identifier: string) {
    const normalized = identifier.trim();
    if (!normalized) return null;

    const exact = await dbCol.walls.findOne({ wallId: normalized });
    if (exact) return exact;

    const whitespaceTolerant = await dbCol.walls.findOne({
        wallId: { $regex: `^\\s*${escapeRegex(normalized)}\\s*$`, $options: 'i' }
    });
    if (whitespaceTolerant) return whitespaceTolerant;

    if (/^[0-9a-f]{24}$/i.test(normalized)) {
        const byId = await dbCol.walls.findById(normalized);
        if (byId) return byId;
    }

    return null;
}

export async function adminListUsers() {
    const users = collections.users;
    const sessions = collections.sessions;

    const [userRecords, activeSessions] = await Promise.all([
        users.find({}).sort({ createdAt: -1 }).limit(500).toArray(),
        sessions
            .find({ expiresAt: { $gt: new Date() } })
            .project({ userId: 1 })
            .toArray()
    ]);

    const activeUserIds = new Set(activeSessions.map((s) => String(s.userId)));

    return userRecords.map((user) => {
        const { _id, ...userFields } = user;
        const id =
            typeof userFields.id === 'string' && userFields.id.trim().length > 0
                ? userFields.id.trim()
                : String(_id);
        return { ...userFields, id, isActiveSession: activeUserIds.has(id) };
    });
}

export async function adminListProjects() {
    const projects = await dbCol.projects.find({}, { sort: { updatedAt: -1 } });
    return projects;
}

export async function adminUpdateProjectCollaborators(
    input: {
        projectId: string;
        collaborators: Array<{ email: string; role: CollaboratorRole }>;
    },
    actorEmail: string,
    auditContext?: AdminAuditContext
) {
    const project = await dbCol.projects.findById(input.projectId);
    if (!project) throw new Error('Project not found');

    const byEmail = new Map<string, { email: string; role: CollaboratorRole }>();
    for (const entry of input.collaborators) {
        const email = entry.email.trim().toLowerCase();
        if (!email) continue;
        byEmail.set(email, { email, role: entry.role });
    }

    if (!Array.from(byEmail.values()).some((c) => c.role === 'owner')) {
        const ownerEmail = project.createdBy.trim().toLowerCase();
        byEmail.set(ownerEmail, { email: ownerEmail, role: 'owner' });
    }
    const normalized = Array.from(byEmail.values());

    const updated = await dbCol.projects.update(project.id, { collaborators: normalized });
    if (!updated) throw new Error('Project not found');

    await logAuditSuccess({
        action: 'ADMIN_PROJECT_COLLABORATORS_UPDATED',
        actorId: actorEmail,
        projectId: project.id,
        resourceType: 'project',
        resourceId: project.id,
        changes: { collaborators: normalized },
        ...withAdminAuditContext(auditContext)
    });

    process.__BROADCAST_PROJECTS_CHANGED__?.(project.id);
    return updated;
}

export async function adminListAuditsPage(input: {
    projectId?: string | null;
    limit?: number;
    cursor?: { createdAt: number; id: string } | null;
    outcomes?: Array<'success' | 'denied' | 'failure' | 'error'>;
    resourceTypes?: Array<
        | 'project'
        | 'commit'
        | 'asset'
        | 'wall'
        | 'device'
        | 'user'
        | 'upload_token'
        | 'start_route'
        | 'ws_message'
        | 'portal_token'
        | 'bootstrap'
        | 'config'
        | 'smtp'
        | 'scope'
        | 'signage_slideshow'
        | 'unknown'
    >;
    operation?: string;
    surface?: 'http' | 'serverfn' | 'ws' | 'yjs' | 'job' | 'system' | 'unknown' | null;
    actorId?: string;
    reasonCode?: string;
}) {
    return dbCol.audits.queryGlobal({
        projectId: input.projectId ?? null,
        limit: input.limit,
        cursor: input.cursor ?? null,
        outcomes: input.outcomes,
        resourceTypes: input.resourceTypes,
        operation: input.operation,
        surface: input.surface ?? undefined,
        actorIds: input.actorId ? [input.actorId] : undefined,
        reasonCodes: input.reasonCode ? [input.reasonCode] : undefined
    });
}

export async function adminGetStats() {
    const [userCount, projectCount, commitCount, assetCount] = await Promise.all([
        collections.users.countDocuments(),
        dbCol.projects.count(),
        dbCol.commits.count(),
        dbCol.assets.count({ deletedAt: { $exists: false } })
    ]);
    const wallIds = await dbCol.walls.listWallIds();
    const wallSummary: Record<string, number> = {};
    for (const wallId of wallIds) {
        wallSummary[wallId] = distinctScreens(clusterWallPresence(wallId).screens).length;
    }

    const mem = process.memoryUsage();
    const nowHr = process.hrtime.bigint();
    const cpuUsage = process.cpuUsage(prevCpuUsage);
    const elapsedUs = Number(nowHr - prevCpuAt) / 1000;
    const cpuPercent =
        elapsedUs > 0
            ? Math.max(0, Math.min(100, ((cpuUsage.user + cpuUsage.system) / elapsedUs) * 100))
            : 0;
    prevCpuUsage = process.cpuUsage();
    prevCpuAt = nowHr;

    const bus = getBusRuntimeTelemetry();
    const incomingTotal = bus.incomingJson + bus.incomingBinary;
    const outgoingTotal = bus.outgoingJson + bus.outgoingBinary;
    let incomingPerSec = 0;
    let outgoingPerSec = 0;
    const nowMs = Date.now();
    if (prevBusSample) {
        const dtSec = Math.max(0.001, (nowMs - prevBusSample.at) / 1000);
        incomingPerSec = Math.max(0, (incomingTotal - prevBusSample.incomingTotal) / dtSec);
        outgoingPerSec = Math.max(0, (outgoingTotal - prevBusSample.outgoingTotal) / dtSec);
    }
    prevBusSample = { at: nowMs, incomingTotal, outgoingTotal };

    return {
        db: { users: userCount, projects: projectCount, commits: commitCount, assets: assetCount },
        live: { ...peerCounts },
        cluster: getCluster()?.status() ?? null,
        uptime: process.uptime(),
        walls: wallSummary,
        system: {
            cpuPercent,
            rssMb: mem.rss / 1024 / 1024,
            heapUsedMb: mem.heapUsed / 1024 / 1024,
            heapTotalMb: mem.heapTotal / 1024 / 1024
        },
        bus: {
            ...bus,
            incomingPerSec,
            outgoingPerSec
        }
    };
}

/** Every wall with its screens counted across the cluster (decisions 95; OPS-02, OPS-17). */
export async function adminListWalls() {
    const wallDocs = await dbCol.walls.find({}, { sort: { lastSeen: -1 } });
    const presence = new Map(
        wallDocs.map((wall) => [String(wall.wallId), clusterWallPresence(String(wall.wallId))])
    );
    const deviceIds = [...presence.values()].flatMap((p) =>
        p.screens.flatMap((s) => (s.deviceId ? [s.deviceId] : []))
    );
    const [enrolled, assignments] = await Promise.all([
        dbCol.devices.aggregateCountByWall(),
        dbCol.devices.findWallAssignmentsByIds([...new Set(deviceIds)])
    ]);
    const enrolledByWall = new Map(enrolled.map((e) => [e.wallId, Number(e.total ?? 0)]));
    const assignedWallOf = new Map(
        assignments.flatMap((d) => (d.id && d.assignedWallId ? [[d.id, d.assignedWallId]] : []))
    ) as Map<string, string>;
    return wallDocs.map((wall) => {
        const wallId = String(wall.wallId);
        return {
            ...wall,
            screens: wallScreenCounts(
                wallId,
                presence.get(wallId)!,
                wall.layoutTemplate,
                enrolledByWall.get(wallId) ?? 0,
                assignedWallOf
            )
        };
    });
}

/** A wall's stage layout template, checked against the stage limits, or null to clear it. */
async function wallLayoutTemplate(layout: StageLayout | null, actorEmail: string) {
    if (!layout) return null;
    const parsed = StageLayout.parse(layout);
    const limits = await getStageLayoutLimits();
    if (parsed.columns > limits.maxColumns || parsed.rows > limits.maxRows) {
        throw new Error(`Wall template grid cannot exceed ${limits.maxColumns}×${limits.maxRows}`);
    }
    return { ...parsed, configuredAt: Date.now(), configuredBy: actorEmail };
}

/** Adds a wall with its drafts setting and layout template in one write: all or nothing. */
export async function adminCreateWall(input: {
    wallId: string;
    name?: string | null;
    site?: string | null;
    allowLivePreview: boolean;
    layout: StageLayout | null;
    actorEmail: string;
}) {
    const wallId = input.wallId.trim();
    if (!wallId) throw new Error('Wall ID is required');
    const layoutTemplate = await wallLayoutTemplate(input.layout, input.actorEmail);
    const now = Date.now();

    const existing = await dbCol.walls.findOne({ wallId });
    if (existing) throw new Error('Wall already exists');

    const wall = await dbCol.walls.insert({
        wallId,
        name: input.name?.trim() || wallId,
        lastSeen: now,
        boundProjectId: null,
        boundCommitId: null,
        boundSlideId: null,
        boundSource: null,
        site: input.site?.trim() || null,
        notes: null,
        allowLivePreview: input.allowLivePreview,
        layoutTemplate
    });
    await logAuditSuccess({
        action: 'WALL_CREATED',
        actorId: input.actorEmail,
        resourceType: 'wall',
        resourceId: wallId,
        changes: { name: wall.name, allowLivePreview: input.allowLivePreview, layoutTemplate }
    });
    return wall;
}

export async function adminGetWall(wallId: string) {
    const targetWallId = wallId.trim();
    if (!targetWallId) throw new Error('Wall ID is required');
    const wall = await findWallById(targetWallId);
    if (!wall) throw new Error('Wall not found');
    // Every screen of the wall, whichever gateway it is connected to (decision 95).
    const presence = clusterWallPresence(String(wall.wallId));
    const connectedPeers = presence.screens;
    const [enrolled, assignments] = await Promise.all([
        dbCol.devices.aggregateCountByWall(),
        dbCol.devices.findWallAssignmentsByIds([
            ...new Set(connectedPeers.flatMap((s) => (s.deviceId ? [s.deviceId] : [])))
        ])
    ]);
    const assignedWallOf = new Map(
        assignments.flatMap((d) => (d.id && d.assignedWallId ? [[d.id, d.assignedWallId]] : []))
    ) as Map<string, string>;
    const observedColumns =
        connectedPeers.length > 0
            ? Math.max(...connectedPeers.map((entry) => entry.col)) + 1
            : null;
    const observedRows =
        connectedPeers.length > 0
            ? Math.max(...connectedPeers.map((entry) => entry.row)) + 1
            : null;
    return {
        wallId: String(wall.wallId ?? targetWallId),
        name: wall.name ? String(wall.name) : null,
        site: wall.site ?? null,
        notes: wall.notes ?? null,
        layoutTemplate: wall.layoutTemplate ?? null,
        allowLivePreview: wall.allowLivePreview === true,
        timingUntil: probeActive(wall, Date.now()) ? wall.timingProbe!.until : 0,
        timingAvailable: !!wall.launchId,
        boundProjectId: wall.boundProjectId ?? null,
        boundCommitId: wall.boundCommitId ?? null,
        boundSlideId: wall.boundSlideId ?? null,
        boundSource: wall.boundSource ?? null,
        bindingTime: wall.bindingTime ?? null,
        connectedScreens: connectedPeers,
        // False while a gateway has not reported: some screens may be missing (decision 95).
        presenceComplete: presence.complete,
        screens: wallScreenCounts(
            String(wall.wallId),
            presence,
            wall.layoutTemplate,
            enrolled.find((e) => e.wallId === String(wall.wallId))?.total ?? 0,
            assignedWallOf
        ),
        observedLayout:
            observedColumns && observedRows
                ? {
                      columns: observedColumns,
                      rows: observedRows,
                      connectedNodes: connectedPeers.length
                  }
                : null
    };
}

/**
 * Saves a wall's name, room and notes, and its layout template when `layout` is given (null
 * clears it): validated first, then one write and one audit entry.
 */
export async function adminUpdateWall(input: {
    wallId: string;
    name?: string | null;
    site?: string | null;
    notes?: string | null;
    layout?: StageLayout | null;
    actorEmail: string;
}): Promise<{ ok: true }> {
    const wallId = input.wallId.trim();
    if (!wallId) throw new Error('Wall ID is required');
    const update = {
        name: input.name?.trim() || wallId,
        site: input.site?.trim() || null,
        notes: input.notes?.trim() || null,
        ...(input.layout !== undefined
            ? { layoutTemplate: await wallLayoutTemplate(input.layout, input.actorEmail) }
            : {})
    };

    const existing = await findWallById(wallId);
    if (!existing) throw new Error('Wall not found');

    const result = await dbCol.walls.update(existing.id, update);
    if (!result) throw new Error('Wall not found');
    if ('layoutTemplate' in update) broadcastGalleryStateSnapshot(String(existing.wallId));
    await logAuditSuccess({
        action: 'WALL_UPDATED',
        actorId: input.actorEmail,
        resourceType: 'wall',
        resourceId: String(existing.wallId ?? wallId),
        changes: update
    });
    return { ok: true };
}

export async function adminDeleteWall(wallId: string) {
    const targetWallId = wallId.trim();
    if (!targetWallId) throw new Error('Wall ID is required');
    const existing = await findWallById(targetWallId);
    if (!existing) throw new Error('Wall not found');
    const resolvedWallId = String(existing.wallId ?? targetWallId).trim();
    if (await dbCol.signageSlideshows.findEnabledByTargetWall(resolvedWallId)) {
        throw new Error('Remove this wall from its enabled slideshow before deleting it');
    }

    unbindWall(resolvedWallId);
    hydrateWallNodes(resolvedWallId);
    notifyControllers(resolvedWallId, false);

    await Promise.all([
        dbCol.walls.delete(existing.id),
        dbCol.devices.detachFromWall(resolvedWallId)
    ]);
    await logAuditSuccess({
        action: 'WALL_DELETED',
        resourceType: 'wall',
        resourceId: resolvedWallId
    });

    process.__BROADCAST_WALL_BINDING_CHANGED__?.(resolvedWallId);
}

export async function adminUpdateWallAllowLivePreview(input: {
    wallId: string;
    allowLivePreview: boolean;
    actorEmail: string;
}) {
    const existing = await findWallById(input.wallId);
    if (!existing) throw new Error('Wall not found');
    const updated = await dbCol.walls.update(existing.id, {
        allowLivePreview: input.allowLivePreview
    });
    if (!updated) throw new Error('Wall not found');
    await logAuditSuccess({
        action: 'WALL_ALLOW_LIVE_PREVIEW_UPDATED',
        actorId: input.actorEmail,
        resourceType: 'wall',
        resourceId: String(existing.wallId),
        changes: { allowLivePreview: input.allowLivePreview }
    });
    return updated.allowLivePreview === true;
}

export async function adminListDevicesForWall(wallId: string) {
    const targetWallId = wallId.trim();
    if (!targetWallId) throw new Error('Wall ID is required');
    const existing = await findWallById(targetWallId);
    if (!existing) throw new Error('Wall not found');
    const resolvedWallId = String(existing.wallId ?? targetWallId).trim();
    const devices = await dbCol.devices.find(
        { assignedWallId: resolvedWallId },
        { sort: { updatedAt: -1 } }
    );
    return devices;
}

export async function adminGetWallBindingMeta(input: {
    boundProjectId?: string | null;
    boundCommitId?: string | null;
    boundSlideId?: string | null;
}) {
    const { boundProjectId, boundCommitId, boundSlideId } = input;
    if (!boundProjectId) {
        return { projectName: null, slideName: null };
    }

    let projectName: string | null = null;
    let slideName: string | null = null;

    try {
        const project = await dbCol.projects.findById(boundProjectId);
        projectName = project?.name ? String(project.name) : null;
    } catch {
        // Keep null fallback when IDs are malformed or project does not exist.
    }

    if (boundCommitId && boundSlideId) {
        try {
            const commit = await dbCol.commits.findById(boundCommitId);
            const rawSlides = commit?.content?.slides;
            if (Array.isArray(rawSlides)) {
                const slide = rawSlides.find(
                    (entry) =>
                        entry &&
                        typeof entry === 'object' &&
                        Reflect.get(entry, 'id') === boundSlideId
                );
                const maybeName = slide ? Reflect.get(slide, 'name') : null;
                slideName =
                    typeof maybeName === 'string' && maybeName.length > 0 ? maybeName : null;
            }
        } catch {
            // Keep null fallback when IDs are malformed or commit does not exist.
        }
    }

    return { projectName, slideName };
}

/** The wall's sources for a stop without the room (decision 102). */
const stopSources: StopSources = {
    wall: (wallId) => dbCol.walls.findByWallId(wallId),
    liveOwner: (wallId, revision) => dbCol.walls.liveOwner(wallId, revision),
    personName: async (email) =>
        (await collections.users.findOne({ email }, { projection: { name: 1 } }))?.name?.trim() ||
        null,
    projectName: async (projectId) => (await dbCol.projects.findById(projectId))?.name ?? null,
    playsSignage: async (wallId) =>
        Boolean(await dbCol.signageSlideshows.findEnabledByTargetWall(wallId)),
    release: (wallId, revision) => releaseBinding(wallId, revision),
    record: ({ actorId, wallId, projectId, changes }) =>
        logAuditSuccess({
            action: 'WALL_PRESENTATION_STOPPED',
            actorId,
            projectId,
            resourceType: 'wall',
            resourceId: wallId,
            changes
        })
};

export function adminWallPresenter(wallId: string) {
    return presenterOf(wallId, stopSources);
}

export function adminStopPresentation(
    actor: { email?: string | null; role?: string | null },
    input: { wallId: string; revision: number; via: StopPath }
) {
    return stopPresentation(actor, input, stopSources);
}

export async function adminDevicesList() {
    return adminListDevices();
}

export async function adminDevicesEnrollBySignature(input: {
    id: string;
    signature: string;
    kind: 'wall' | 'gallery' | 'controller';
    wallId: string;
    assignedBy: string;
}) {
    const wall = await findWallById(input.wallId);
    if (!wall) throw new Error('Wall not found');
    const resolvedWallId = String(wall.wallId ?? input.wallId).trim();
    const enrolled = await adminEnrollDeviceBySignature({
        ...input,
        wallId: resolvedWallId
    });
    process.__REBOOT_DEVICE__?.(
        enrolled.id,
        typeof enrolled.publicKey === 'string' ? enrolled.publicKey : undefined
    );
    return enrolled;
}

export async function adminDeleteDevice(input: { id: string; deletedBy: string }) {
    const id = input.id.trim();
    if (!id) throw new Error('Device ID is required');

    const existing = await dbCol.devices.findById(id);
    if (!existing) throw new Error('Device not found');

    await dbCol.devices.delete(id);
    await logAuditSuccess({
        action: 'DEVICE_DELETED',
        actorId: input.deletedBy,
        resourceType: 'device',
        resourceId: id
    });
    process.__DISCONNECT_DEVICE__?.(id);

    return { ok: true };
}

export async function adminRecomputeBusAuthContext(input: { email?: string }) {
    const payload = {
        ...(input.email ? { email: input.email } : {})
    };

    const [busSettled, yjsSettled] = await Promise.allSettled([
        process.__BUS_RECOMPUTE_AUTH_CONTEXT__?.(payload),
        process.__YJS_RECOMPUTE_AUTH_CONTEXT__?.(payload)
    ]);

    if (busSettled.status === 'rejected') {
        console.warn('[Admin] BUS auth-context recompute failed', busSettled.reason);
    }
    if (yjsSettled.status === 'rejected') {
        console.warn('[Admin] YJS auth-context recompute failed', yjsSettled.reason);
    }

    return {
        bus: busSettled.status === 'fulfilled' ? busSettled.value : null,
        yjs: yjsSettled.status === 'fulfilled' ? yjsSettled.value : null
    };
}

export async function adminSetUserBanStatus(input: {
    userId: string;
    banned: boolean;
    actorEmail: string;
}) {
    const userId = input.userId.trim();
    if (!userId) throw new Error('User ID is required');

    const user = await resolveUserByBetterAuthId(userId);
    if (!user) throw new Error('User not found');
    if (user.email === input.actorEmail)
        throw new Error('You cannot modify your own account status');

    const headers = getRequest().headers;

    if (input.banned) {
        await auth.api.banUser({
            headers,
            body: { userId }
        });
    } else {
        await auth.api.unbanUser({
            headers,
            body: { userId }
        });
    }

    if (typeof user.email === 'string' && user.email.length > 0) {
        await new RolesCollection(roleDb).accountChanged(user.email);
        await adminRecomputeBusAuthContext({ email: user.email });
    }

    await logAuditSuccess({
        action: input.banned ? 'ADMIN_USER_BANNED' : 'ADMIN_USER_UNBANNED',
        actorId: input.actorEmail,
        resourceType: 'user',
        resourceId: userId,
        changes: { banned: input.banned }
    });
}

export async function adminSetUserRole(input: {
    userId?: string | null;
    userEmail?: string | null;
    role: AccountRole;
    actorEmail: string;
}) {
    const userId = (input.userId ?? '').trim();
    const userEmail = (input.userEmail ?? '').trim().toLowerCase();
    if (!userId && !userEmail) throw new Error('User identifier is required');

    let user = null;
    if (userId) {
        user = await resolveUserByBetterAuthId(userId);
    }
    if (!user && userEmail) {
        user = await collections.users.findOne(
            { email: userEmail },
            { projection: { _id: 1, email: 1, id: 1, role: 1 } }
        );
    }

    if (!user) throw new Error('User not found');
    if (user.email === input.actorEmail) throw new Error('You cannot modify your own role');

    const currentRole = accountRole(user.role);
    if (currentRole === input.role) return;

    if (currentRole === 'admin' && input.role !== 'admin') {
        const adminCount = await collections.users.countDocuments({ role: 'admin' });
        if (adminCount <= 1) {
            throw new Error('Cannot demote the last remaining admin');
        }
    }

    const headers = getRequest().headers;

    const betterAuthUserId =
        typeof user.id === 'string' && user.id.trim().length > 0 ? user.id.trim() : null;
    if (betterAuthUserId) {
        await auth.api.setRole({
            headers,
            body: { userId: betterAuthUserId, role: input.role }
        });
    } else {
        await collections.users.updateOne(
            { _id: user._id },
            { $set: { role: input.role, updatedAt: new Date() } }
        );
    }

    if (typeof user.email === 'string' && user.email.length > 0) {
        await new RolesCollection(roleDb).accountChanged(user.email);
        await adminRecomputeBusAuthContext({ email: user.email });
    }

    await logAuditSuccess({
        action: 'ADMIN_USER_ROLE_UPDATED',
        actorId: input.actorEmail,
        resourceType: 'user',
        resourceId: betterAuthUserId ?? String(user._id),
        changes: { role: input.role }
    });
}

/** The trusted-publisher grant: an Editor holding it publishes projects they own or edit (decision 40). */
export async function adminSetUserTrustedPublisher(input: {
    userId: string;
    trustedPublisher: boolean;
    actorEmail: string;
}) {
    const userId = input.userId.trim();
    if (!userId) throw new Error('User ID is required');

    const user = await resolveUserByBetterAuthId(userId);
    if (!user) throw new Error('User not found');
    if ((user.trustedPublisher === true) === input.trustedPublisher) return;

    await auth.api.adminUpdateUser({
        headers: getRequest().headers,
        body: { userId, data: { trustedPublisher: input.trustedPublisher } }
    });

    if (typeof user.email === 'string' && user.email.length > 0) {
        await new RolesCollection(roleDb).accountChanged(user.email);
        await adminRecomputeBusAuthContext({ email: user.email });
    }

    await logAuditSuccess({
        action: 'ADMIN_USER_TRUSTED_PUBLISHER_UPDATED',
        actorId: input.actorEmail,
        resourceType: 'user',
        resourceId: userId,
        changes: { trustedPublisher: input.trustedPublisher }
    });
}

export async function adminImpersonateUser(input: {
    userId: string;
    actorEmail: string;
    actorRole?: string;
}) {
    const userId = input.userId.trim();
    if (!userId) throw new Error('User ID is required');

    const targetUser = await resolveUserByBetterAuthId(userId);
    if (!targetUser) throw new Error('User not found');
    if (targetUser.email === input.actorEmail) throw new Error('You cannot impersonate yourself');

    const headers = getRequest().headers;
    const result = await auth.api.impersonateUser({
        headers,
        body: { userId },
        returnHeaders: true
    });
    forwardSetCookieHeaders(result);

    const impersonator = await collections.users.findOne(
        { email: input.actorEmail.toLowerCase() },
        { projection: { id: 1, email: 1, role: 1 } }
    );
    const actorId = `user:${input.actorEmail.toLowerCase()}`;

    await logAuditSuccess({
        action: 'ADMIN_USER_IMPERSONATION_STARTED',
        actorId,
        resourceType: 'user',
        resourceId: userId,
        authContext: {
            user: {
                email: input.actorEmail.toLowerCase(),
                role: accountRole(input.actorRole)
            }
        },
        changes: {
            targetUserId: userId,
            targetUserEmail: typeof targetUser.email === 'string' ? targetUser.email : null,
            impersonatorUserId: typeof impersonator?.id === 'string' ? impersonator.id : null,
            impersonatorEmail: input.actorEmail.toLowerCase()
        }
    });
}

export async function adminStopImpersonation(input: {
    currentEmail: string;
    currentRole?: string;
}) {
    const headers = getRequest().headers;
    const sessionRaw = await auth.api.getSession({ headers });
    const authSession =
        sessionRaw &&
        typeof sessionRaw === 'object' &&
        'response' in (sessionRaw as Record<string, unknown>)
            ? ((sessionRaw as { response?: unknown }).response ?? null)
            : sessionRaw;
    const sessionRecord =
        authSession && typeof authSession === 'object'
            ? ((authSession as { session?: unknown }).session ?? null)
            : null;
    const impersonatedBy =
        sessionRecord && typeof sessionRecord === 'object'
            ? ((sessionRecord as { impersonatedBy?: unknown }).impersonatedBy ?? null)
            : null;

    if (typeof impersonatedBy !== 'string' || impersonatedBy.length === 0) {
        throw new Error('No active impersonation session');
    }

    const impersonator = await resolveUserByBetterAuthId(impersonatedBy);

    const stopResult = await auth.api.stopImpersonating({
        headers,
        returnHeaders: true
    });
    forwardSetCookieHeaders(stopResult);

    const restoredUser =
        stopResult &&
        typeof stopResult === 'object' &&
        'response' in (stopResult as Record<string, unknown>)
            ? (((stopResult as { response?: { user?: { email?: unknown } } }).response?.user
                  ?.email as string | undefined) ?? null)
            : null;

    await logAuditSuccess({
        action: 'ADMIN_USER_IMPERSONATION_ENDED',
        actorId:
            typeof impersonator?.email === 'string'
                ? `user:${impersonator.email.toLowerCase()}`
                : `user:${input.currentEmail.toLowerCase()}`,
        resourceType: 'user',
        resourceId: typeof impersonator?.id === 'string' ? impersonator.id : impersonatedBy,
        authContext: {
            user: {
                email: input.currentEmail.toLowerCase(),
                role: accountRole(input.currentRole),
                impersonatedBy
            }
        },
        changes: {
            impersonatorUserId:
                typeof impersonator?.id === 'string' ? impersonator.id : impersonatedBy,
            impersonatorEmail: typeof impersonator?.email === 'string' ? impersonator.email : null,
            impersonatedUserEmail: input.currentEmail.toLowerCase(),
            restoredUserEmail: restoredUser
        }
    });
}

export async function adminListPublicAssets() {
    const assets = await dbCol.assets.findPublic(false, { sort: { createdAt: -1 } });
    return assets;
}

export async function adminDeletePublicAsset(assetId: string, userEmail: string) {
    const asset = await dbCol.assets.findById(assetId);
    if (!asset || !asset.public || asset.deletedAt) throw new Error('Public asset not found');

    await dbCol.assets.softDelete(assetId, userEmail);
    await logAuditSuccess({
        action: 'PUBLIC_ASSET_DELETED',
        actorId: userEmail,
        projectId: asset.projectId,
        resourceType: 'asset',
        resourceId: assetId
    });
}

type ConfigField = {
    key: string;
    label: string;
    help?: string;
    encrypted: boolean;
    type: 'string' | 'number' | 'boolean' | 'secret';
    placeholder?: string;
};

export const ADMIN_CONFIG_FIELDS: ConfigField[] = [
    {
        key: 'execution.backend',
        label: 'Services per project on each worker',
        help: 'Persistent backends and services one project may run on a worker.',
        encrypted: false,
        type: 'number',
        placeholder: '8'
    },
    {
        key: 'execution.preview',
        label: 'Previews per project on each worker',
        help: 'Preview processes one project may run on a worker.',
        encrypted: false,
        type: 'number',
        placeholder: '6'
    },
    {
        key: 'execution.reserve',
        label: 'Slots kept from previews',
        help: 'Worker slots previews may never use, so walls keep running.',
        encrypted: false,
        type: 'number',
        placeholder: '2'
    },
    {
        key: 'execution.request',
        label: 'Functions and tasks per project on each worker',
        help: 'Functions and tasks one project may run at the same time on a worker.',
        encrypted: false,
        type: 'number',
        placeholder: '2'
    },
    {
        key: 'smtp.host',
        label: 'Mail server',
        encrypted: false,
        type: 'string',
        placeholder: 'smtp.example.com'
    },
    { key: 'smtp.port', label: 'Port', encrypted: false, type: 'number', placeholder: '587' },
    {
        key: 'smtp.secure',
        label: 'Use TLS from the start',
        help: 'Usually on for port 465 and off for 587.',
        encrypted: false,
        type: 'boolean'
    },
    {
        key: 'smtp.requireTLS',
        label: 'Require TLS',
        help: 'Refuse to send if the server does not upgrade to TLS.',
        encrypted: false,
        type: 'boolean'
    },
    {
        key: 'smtp.ignoreTLS',
        label: 'Never upgrade to TLS',
        encrypted: false,
        type: 'boolean'
    },
    {
        key: 'smtp.tlsRejectUnauthorized',
        label: 'Reject untrusted certificates',
        encrypted: false,
        type: 'boolean'
    },
    {
        key: 'smtp.tlsServername',
        label: 'TLS server name',
        help: 'The name on the server certificate, if it differs from the mail server.',
        encrypted: false,
        type: 'string',
        placeholder: 'smtp.example.com'
    },
    {
        key: 'smtp.connectionTimeoutMs',
        label: 'Connection timeout (ms)',
        encrypted: false,
        type: 'number',
        placeholder: '10000'
    },
    { key: 'smtp.user', label: 'Account', encrypted: false, type: 'string' },
    {
        key: 'smtp.pass',
        label: 'Password',
        help: 'Stored encrypted and never shown again.',
        encrypted: true,
        type: 'secret'
    },
    {
        key: 'smtp.from',
        label: 'Send as',
        encrypted: false,
        type: 'string',
        placeholder: 'noreply@example.com'
    }
];

export async function adminListConfig() {
    const entries = await listConfigEntries();
    const byKey = new Map(entries.map((entry) => [entry.key, entry]));

    return ADMIN_CONFIG_FIELDS.map((field) => {
        const current = byKey.get(field.key);
        return {
            ...field,
            value: current?.value ?? null,
            isSet: current?.isSet ?? false,
            updatedAt: current?.updatedAt ?? null,
            updatedBy: current?.updatedBy ?? null,
            version: current?.version ?? 0
        };
    });
}

function normalizeConfigValue(field: ConfigField, value: string): unknown {
    if (field.type === 'number') {
        const num = Number(value);
        if (field.key.startsWith('execution.') && (!Number.isInteger(num) || num < 1 || num > 16))
            throw Error('Use a whole number from 1 to 16');
        if (!Number.isFinite(num)) throw new Error(`${field.label} must be a valid number`);
        return num;
    }
    if (field.type === 'boolean') {
        return value === 'true';
    }
    return value;
}

export async function adminSetConfig(
    input: { key: string; value: string; updatedBy: string },
    auditContext?: AdminAuditContext
) {
    const field = ADMIN_CONFIG_FIELDS.find((f) => f.key === input.key);
    if (!field) throw new Error('Unsupported config key');

    if (field.encrypted && input.value.trim() === '') {
        throw new Error(`${field.label} cannot be empty`);
    }

    await setConfigValue({
        key: field.key,
        value: normalizeConfigValue(field, input.value),
        encrypted: field.encrypted,
        updatedBy: input.updatedBy
    });

    await logAuditSuccess({
        action: 'ADMIN_CONFIG_UPDATED',
        actorId: input.updatedBy,
        resourceType: 'config',
        resourceId: field.key,
        changes: {
            encrypted: field.encrypted,
            valueSet: true
        },
        ...withAdminAuditContext(auditContext)
    });
}

export async function adminSendSmtpTest(
    input: { to: string; actorEmail: string },
    auditContext?: AdminAuditContext
) {
    const smtp = await getSmtpConfig();
    if (!smtp) {
        throw new Error(
            'SMTP configuration is incomplete. Please configure all SMTP fields first.'
        );
    }

    const transporter = await createSmtpTransport(smtp);

    await transporter.sendMail({
        from: smtp.from,
        to: input.to,
        subject: 'Vizzy Studio SMTP test',
        html: '<p>This is a test email from Vizzy Studio admin configuration.</p>'
    });

    await logAuditSuccess({
        action: 'ADMIN_SMTP_TEST_SENT',
        actorId: input.actorEmail,
        resourceType: 'smtp',
        resourceId: input.to,
        changes: { to: input.to },
        ...withAdminAuditContext(auditContext)
    });

    return { ok: true };
}

/** Reloads a wall's screens, or one screen, on every gateway. Returns how many screens were asked. */
export async function reloadWallScreens(
    wallId: string,
    node: { c: number; r: number } | undefined,
    actor: string
) {
    const wall = await findWallById(wallId);
    if (!wall) throw Error('Wall not found');
    const reboot = process.__REBOOT_WALL__;
    if (!reboot) throw Error('Screens cannot be reached from this server right now.');
    const sent = await rebootAcrossGateways(reboot, String(wall.wallId), node);
    await logAuditSuccess({
        action: 'WALL_SCREENS_RELOADED',
        actorId: actor,
        resourceType: 'wall',
        resourceId: String(wall.wallId),
        changes: { node: node ?? null, sent }
    });
    return sent;
}

export async function setTimingProbe(wallId: string, enabled: boolean, actor: string) {
    const wall = await findWallById(wallId);
    if (!wall) throw Error('Wall not found');
    if (enabled && !wall.launchId)
        throw Error('Launch a presentation before starting diagnostics.');
    const timingProbe = enabled ? { launch: wall.launchId!, until: Date.now() + 300000 } : null;
    if (!(await dbCol.walls.update(wall.id, { timingProbe }))) throw Error('Wall update failed');
    await logAuditSuccess({
        action: 'WALL_TIMING_PROBE_UPDATED',
        actorId: actor,
        resourceType: 'wall',
        resourceId: String(wall.wallId),
        changes: { enabled, until: timingProbe?.until ?? 0 }
    });
    return timingProbe?.until ?? 0;
}
