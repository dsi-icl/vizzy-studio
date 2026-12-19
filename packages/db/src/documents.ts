import '@tanstack/react-start/server-only';
import type { Binary, ObjectId } from 'mongodb';

import type {
    CollaboratorRole,
    ImageDeepZoomAsset,
    ProjectStage,
    ProjectVisibility,
    StageLayout
} from './schema';

export type { ProjectStage, StageLayout };

// JSON-compatible value type — safe for TanStack Start server function return values.
export type JsonPrimitive = string | number | boolean | null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

// ── Better Auth managed ───────────────────────────────────────────────────────
// Minimal interfaces covering only the fields accessed by application code.
// Better Auth owns the write path for these two collections.
// Timestamps remain as Date — Better Auth controls the format.

export interface UserDocument {
    roleIds?: string[];
    permissionsVersion?: number;
    _id: ObjectId;
    id: string;
    email: string;
    name?: string | null;
    image?: string | null;
    role?: string | null;
    trustedPublisher?: boolean | null;
    lastSeen?: Date | null;
    banned?: boolean | null;
    emailVerified?: boolean | null;
    createdAt: Date;
    updatedAt: Date;
}

export interface SessionDocument {
    _id: ObjectId;
    userId: string;
    token: string;
    expiresAt: Date;
    ipAddress?: string | null;
    userAgent?: string | null;
    createdAt: Date;
    updatedAt: Date;
}

// ── Application collections ───────────────────────────────────────────────────
// All timestamps are epoch milliseconds (number).
// The collection layer normalises legacy string / Date values on read via fromDB().

export interface ProjectDocument {
    workspaceVersion?: 1;
    _id: ObjectId;
    id: string;
    name: string;
    authorOrganisation: string;
    description: string;
    tags: string[];
    visibility: ProjectVisibility;
    heroImages: string[];
    customControlUrl?: string | null;
    customRenderUrl?: string | null;
    customRenderCompat: boolean;
    customRenderProxy: boolean;
    collaborators: Array<{ email: string; role: CollaboratorRole }>;
    /** Shared palette of recently picked colours, most recent first. */
    recentColours?: string[];
    defaultStageId: string;
    stages: ProjectStage[];
    deletedAt?: number | null;
    deletedBy?: string | null;
    createdBy: string;
    createdAt: number;
    updatedAt: number;
}

export interface CommitDocument {
    workspaceBranch?: string;
    contentRevision?: number;
    _id: ObjectId;
    id: string;
    projectId: string;
    stageId: string;
    parentId: string | null;
    authorEmail: string | null;
    message: string;
    content: {
        slides: Array<{
            /** The slide's one background (decision 88): a screen program or a built-in style. */
            program?:
                | {
                      kind: 'slide';
                      name: string;
                      cue?: string;
                      restart?: boolean;
                      parameters?: Record<string, string | boolean | number>;
                  }
                | {
                      kind: 'builtin';
                      style: 'solid' | 'waves' | 'particle' | 'i-pattern';
                      backgroundColor: string;
                      atmosphereColor: string;
                      motifColor1: string;
                      motifColor2: string;
                      noiseSeed: number;
                      speedFactor: number;
                  };
            id: string;
            order: number;
            name: string;
            layers: Array<{ [key: string]: JsonValue }>;
        }>;
    };
    isAutoSave: boolean;
    isMutableHead: boolean;
    /**
     * The release number, given the first time this saved version is published: one sequence per
     * format, stored in `releaseSequences` and never reused (decisions 41 and 92).
     */
    releaseNumber?: number;
    createdAt: number;
    updatedAt?: number;
}

export interface AssetDocument {
    /** Immutable workspace manifest for this upload and its completed renditions. */
    mediaIndex?: { version: string; index: string };
    videoOriginal?: { file: string; bytes: number };
    mediaProcessing?: boolean;
    mediaFailed?: boolean;
    mediaProgress?: number;
    /** Folder path in its library (a project or shared media; see mediaFolders.ts). Missing when unfiled. */
    folder?: string;
    /** Video duration in seconds, when supplied by the uploader. */
    duration?: number;
    _id: ObjectId;
    id: string;
    projectId: string;
    name: string;
    url: string;
    size: number;
    mimeType?: string | null;
    blurhash?: string | null;
    previewUrl?: string | null;
    /** New tiled uploads only. Missing means the existing image processing path. */
    deepZoom?: ImageDeepZoomAsset;
    /** Internal queue identity for new tiled uploads; never derived for legacy assets. */
    deepZoomJobId?: string;
    sizes?: number[] | null;
    public?: boolean | null;
    /** Set on auto-generated assets (e.g. web screenshots) to exclude from library listings */
    hidden?: boolean;
    deletedAt?: number | null;
    deletedBy?: string | null;
    createdAt: number;
    createdBy: string;
    updatedAt?: number;
}

export interface WallPreview {
    id: string;
    artifact: string;
    until: number;
    previous: { projectId: string; commitId: string; slideId: string; source: 'gallery' } | null;
}
export interface WallDocument {
    programPreview?: WallPreview | null;
    _id: ObjectId;
    id: string;
    wallId: string;
    name: string;
    connectedNodes?: number;
    lastSeen: number;
    boundProjectId?: string | null;
    boundCommitId?: string | null;
    boundSlideId?: string | null;
    boundSource?: 'live' | 'gallery' | 'signage' | null;
    bindingRevision?: number;
    launchId?: string | null;
    bindingTime?: number;
    /**
     * A live binding kept because peer presence stayed unknown past the vacancy retries: when
     * that was first noticed. Cleared when the binding changes or presence is known again.
     */
    presenceUnknownSince?: number | null;
    layoutTemplate?: (StageLayout & { configuredAt: number; configuredBy: string }) | null;
    allowLivePreview?: boolean;
    timingProbe?: { launch: string; until: number } | null;
    site?: string | null;
    notes?: string | null;
    createdAt: number;
    updatedAt?: number;
}

export interface SignageSlideEntry {
    id: string;
    projectId: string;
    slideId: string;
    displayDurationMs?: number;
    gapDurationMs?: number;
}

export interface SignageSlideshowDocument {
    _id: ObjectId;
    id: string;
    name: string;
    layout: StageLayout;
    defaultDisplayDurationMs: number;
    defaultGapDurationMs: number;
    gapMode: 'hold' | 'blank';
    entries: SignageSlideEntry[];
    targetWallIds: string[];
    enabled: boolean;
    createdBy: string;
    collaborators: Array<{ email: string; role: 'viewer' | 'editor' }>;
    deletedAt?: number | null;
    deletedBy?: string | null;
    createdAt: number;
    updatedAt: number;
}

export type DeviceKind = 'wall' | 'gallery' | 'controller';
export type DeviceStatus = 'pending' | 'active' | 'revoked';

export interface DeviceDocument {
    _id: ObjectId;
    id: string;
    publicKey: string;
    kind: DeviceKind;
    status: DeviceStatus;
    assignedWallId?: string | null;
    assignedAt?: number;
    assignedBy?: string;
    createdAt: number;
    updatedAt: number;
    lastSeenAt?: number | null;
    label?: string | null;
    notes?: string | null;
}

export interface YDocDocument {
    _id: ObjectId;
    id: string;
    scope: string;
    data: Binary;
    createdAt: number;
    updatedAt: number;
}

export interface AuthContext {
    guest?: boolean;
    user?: {
        email: string;
        /** Null when the stored role is unknown: no capability (decision 107). */
        role: import('./permissions').AccountRole | null;
        permissions?: import('./permissions').Permission[];
        trustedPublisher?: boolean;
        impersonatedBy?: string;
    };
    device?: {
        id: string;
        kind: 'wall' | 'controller' | 'gallery';
        wallId?: string;
    };
    portal?: {
        revision?: number;
        expiresAt?: number;
        wallId: string;
    };
}

export interface AuditExecutionContext {
    surface?: 'http' | 'serverfn' | 'ws' | 'yjs' | 'job' | 'system' | 'unknown' | null;
    operation?: string | null;
    method?: string | null;
    path?: string | null;
    requestId?: string | null;
    peerId?: string | null;
    ip?: string | null;
    userAgent?: string | null;
    details?: { [key: string]: JsonValue } | null;
}

export type AuditResourceType =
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
    | 'unknown';

export interface AuditLogDocument {
    _id: ObjectId;
    id: string;
    projectId: string | null;
    actorId: string | null;
    action: string;
    outcome: 'success' | 'denied' | 'failure' | 'error';
    resourceType?: AuditResourceType | null;
    resourceId?: string | null;
    reasonCode?: string | null;
    changes?: { [key: string]: JsonValue } | null;
    error?: string | null;
    authContext?: AuthContext | null;
    executionContext?: AuditExecutionContext | null;
    buildCommitSha?: string | null;
    createdAt: number;
}
