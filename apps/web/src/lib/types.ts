import {
    ImageDeepZoomAsset,
    ImageDeepZoomLayer,
    StageLayout as StageLayoutSchema,
    type StageLayout
} from '@repo/db/schema';

import { z } from '~/lib/zod';

import { motionSchema } from './motion';

/**
 * Version stamped on a text layer whose `textState` is written alongside
 * `textHtml`. A layer without `textFormat` predates structured state and is
 * readable only through its HTML. Bump when the serialized shape changes.
 */
export const TEXT_FORMAT_VERSION = 1;

// ── Layer schemas ────────────────────────────────────────────────────────────

export const MAP_STYLE_IDS = [
    'protomaps-light',
    'protomaps-dark',
    'protomaps-darkvizgray',
    'protomaps-darkvizwhite'
] as const;

export const DEFAULT_MAP_STYLE_ID = 'protomaps-light';

export const MAP_STYLE_OPTIONS = [
    { value: 'protomaps-light', label: 'Light' },
    { value: 'protomaps-dark', label: 'Dark' },
    { value: 'protomaps-darkvizgray', label: 'Dark Gray' },
    { value: 'protomaps-darkvizwhite', label: 'Dark White' }
] satisfies Array<{ value: MapStyleId; label: string }>;

export type MapStyleId = (typeof MAP_STYLE_IDS)[number];

const LayerPositionStateSchema = z.object({
    cx: z.number(),
    cy: z.number(),
    width: z.number(),
    height: z.number(),
    rotation: z.number(),
    scaleX: z.number(),
    scaleY: z.number()
});

export type LayerPositionState = z.infer<typeof LayerPositionStateSchema>;

const LayerFilterStateSchema = z.object({
    enabled: z.boolean().default(false),
    grayscale: z.boolean().default(false),
    invert: z.boolean().default(false),
    brightness: z.number().default(100),
    contrast: z.number().default(100),
    hueRotate: z.number().default(0),
    saturation: z.number().default(100),
    blur: z.number().default(0)
});

export type LayerFilterState = z.infer<typeof LayerFilterStateSchema>;

const LayerConfigStateSchema = z
    .object({
        zIndex: z.number(),
        visible: z.boolean().default(true),
        locked: z.boolean().optional(),
        /** A name people gave the layer (decision 89); otherwise it is named from its content. */
        label: z.string().trim().min(1).max(80).optional(),
        timedImage: z.boolean().optional(),
        motion: motionSchema.optional(),
        filters: LayerFilterStateSchema.optional()
    })
    .extend(LayerPositionStateSchema.shape);

const LayerPlaybackStateSchema = z.object({
    status: z.enum(['playing', 'paused']),
    anchorMediaTime: z.number(),
    anchorServerTime: z.number()
});

const LayerBaseSchema = z.object({ numericId: z.number(), config: LayerConfigStateSchema });

const MediaLayerBaseSchema = LayerBaseSchema.extend({
    name: z.string().optional()
});

// Legacy commits may store variant metadata in inconsistent shapes.
// Normalize any non-array or non-numeric values to undefined.
const OptionalSizesSchema = z
    .preprocess((value) => {
        if (!Array.isArray(value)) return undefined;
        const numericSizes = value.filter((size): size is number => typeof size === 'number');
        return numericSizes.length > 0 ? numericSizes : undefined;
    }, z.array(z.number()))
    .optional();

/** Normalize old layer records before validating hydrate and seed messages. */
export const migrateLegacyLayer = (layer: unknown): unknown => {
    if (!layer || typeof layer !== 'object') return layer;
    const candidate = layer as Record<string, unknown>;
    if (candidate.type === 'video') {
        // Older direct canvas uploads omitted these fields. A single invalid
        // video otherwise makes the whole slide's hydrate message unreadable.
        const validPlayback = LayerPlaybackStateSchema.safeParse(candidate.playback).success;
        if (
            typeof candidate.loop === 'boolean' &&
            typeof candidate.duration === 'number' &&
            Number.isFinite(candidate.duration) &&
            typeof candidate.rvfcActive === 'boolean' &&
            validPlayback
        ) {
            return layer;
        }
        return {
            ...candidate,
            loop: typeof candidate.loop === 'boolean' ? candidate.loop : true,
            duration:
                typeof candidate.duration === 'number' && Number.isFinite(candidate.duration)
                    ? candidate.duration
                    : 0,
            rvfcActive: typeof candidate.rvfcActive === 'boolean' ? candidate.rvfcActive : false,
            playback: validPlayback
                ? candidate.playback
                : {
                      status: 'paused',
                      anchorMediaTime: 0,
                      anchorServerTime: 0
                  }
        };
    }
    if (candidate.type !== 'shape' || candidate.shape !== 'circle') return layer;

    const config = (candidate.config ?? {}) as Record<string, unknown>;
    const width = typeof config.width === 'number' ? config.width : 0;
    const height = typeof config.height === 'number' ? config.height : 0;

    // Only the name and the centre move. Every other field — fill, strokeColor,
    // strokeDash, strokeWidth, and the rest of config — carries over untouched.
    return {
        ...candidate,
        shape: 'oval',
        config: {
            ...config,
            cx: typeof config.cx === 'number' ? config.cx - width / 2 : config.cx,
            cy: typeof config.cy === 'number' ? config.cy - height / 2 : config.cy
        }
    };
};

export const migrateLegacyLayers = <T>(layers: T[]): T[] =>
    layers.map((layer) => migrateLegacyLayer(layer) as T);

const ProgramValuesSchema = z
    .record(
        z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
        z.union([z.string().max(4096), z.number().finite(), z.boolean()])
    )
    .refine((v) => Object.keys(v).length <= 64)
    .optional();
const LayerVariantSchema = z.discriminatedUnion('type', [
    z
        .object({
            type: z.literal('video'),
            url: z.string(),
            stillImage: z.string().optional(),
            loop: z.boolean(),
            duration: z.number(),
            rvfcActive: z.boolean(),
            blurhash: z.string().optional(),
            playback: LayerPlaybackStateSchema
        })
        .extend(MediaLayerBaseSchema.shape),
    z
        .object({
            type: z.literal('image'),
            url: z.string(),
            blurhash: z.string().optional(),
            deepZoom: ImageDeepZoomLayer.optional()
        })
        .extend(MediaLayerBaseSchema.shape),
    z
        .object({
            type: z.literal('text'),
            /** Derived render artifact. Consumed by the canvas, wall and viewers. */
            textHtml: z.string(),
            /** Serialized Lexical editor state. Canonical when present. */
            textState: z.string().optional(),
            /** Absent means legacy, HTML-only. See TEXT_FORMAT_VERSION. */
            textFormat: z.number().int().nonnegative().optional()
        })
        .extend(LayerBaseSchema.shape),
    z
        .object({
            type: z.literal('map'),
            style: z.enum(MAP_STYLE_IDS).default(DEFAULT_MAP_STYLE_ID),
            /** Authoring viewport pixels per stage pixel; keeps editor framing on the wall. */
            viewportScale: z.number().positive().optional(),
            view: z.object({
                latitude: z.number(),
                longitude: z.number(),
                zoom: z.number(),
                bearing: z.number(),
                pitch: z.number()
            })
        })
        .extend(LayerBaseSchema.shape),
    z
        .object({
            type: z.literal('web'),
            programValues: ProgramValuesSchema,
            url: z.string(),
            proxy: z.boolean().optional(),
            scale: z.number().default(1),
            stillImage: z.string().optional(),
            stillImageSizes: OptionalSizesSchema,
            blurhash: z.string().optional()
        })
        .extend(LayerBaseSchema.shape),
    z
        .object({
            type: z.literal('line'),
            line: z.array(z.number()),
            linePaths: z.array(z.array(z.number())).optional(),
            strokeColor: z.string(),
            strokeDash: z.array(z.number()),
            strokeWidth: z.number()
        })
        .extend(LayerBaseSchema.shape),
    z
        .object({
            type: z.literal('shape'),
            shape: z.enum(['rectangle', 'oval']),
            fill: z.string(),
            strokeColor: z.string(),
            strokeDash: z.array(z.number()),
            strokeWidth: z.number(),
            cornerRadius: z.number().nonnegative().default(0)
        })
        .extend(LayerBaseSchema.shape)
]);

export const LayerSchema = z.preprocess(migrateLegacyLayer, LayerVariantSchema);

export type Layer = z.infer<typeof LayerSchema>;

type LineLayer = Extract<Layer, { type: 'line' }>;

export function getLinePaths(layer: LineLayer): number[][] {
    return layer.linePaths ?? (layer.line.length === 0 ? [] : [layer.line]);
}

// ── Hello schema (exported separately for handshake-only validation) ─────────

const HelloMessageBaseSchema = z.object({ type: z.literal('hello') });

export const HelloSchema = z.discriminatedUnion('specimen', [
    HelloMessageBaseSchema.extend({
        specimen: z.literal('wall'),
        wallId: z.string(),
        col: z.number(),
        row: z.number(),
        devicePublicKey: z.string().optional()
    }),
    HelloMessageBaseSchema.extend({
        specimen: z.literal('controller'),
        wallId: z.string(),
        devicePublicKey: z.string().optional()
    }),
    HelloMessageBaseSchema.extend({
        specimen: z.literal('editor')
    }),
    HelloMessageBaseSchema.extend({
        specimen: z.literal('gallery'),
        wallId: z.string().optional(),
        devicePublicKey: z.string().optional()
    })
]);

// ── Full message schema (kept for diagnostics fallback & client-side use) ────

/** A screen program from the project's code (`slides/Name/screen.tsx`). */
export const ScreenProgramSchema = z
    .object({
        kind: z.literal('slide'),
        name: z
            .string()
            .regex(/^[A-Za-z][A-Za-z0-9_-]*$/)
            .max(128),
        cue: z.string().max(256).optional(),
        restart: z.boolean().optional(),
        parameters: ProgramValuesSchema
    })
    .strict();
export type ScreenProgram = z.infer<typeof ScreenProgramSchema>;

/** Backgrounds that ship with Vizzy (decision 88). They are never files in a project. */
export const BUILT_IN_BACKGROUNDS = ['solid', 'waves', 'particle', 'i-pattern'] as const;
export type BuiltInStyle = (typeof BUILT_IN_BACKGROUNDS)[number];
const colour = z.string().min(1).max(64);
export const BuiltInBackgroundSchema = z
    .object({
        kind: z.literal('builtin'),
        style: z.enum(BUILT_IN_BACKGROUNDS),
        backgroundColor: colour,
        atmosphereColor: colour,
        motifColor1: colour,
        motifColor2: colour,
        noiseSeed: z.int().min(0).max(9999),
        speedFactor: z.number().min(0).max(20)
    })
    .strict();
export type BuiltInBackground = z.infer<typeof BuiltInBackgroundSchema>;

/**
 * A slide's one background (decision 88): a built-in style or a screen program. The wall runs
 * either live; the editor shows a still. Stored as the slide's `program`.
 */
export const SlideProgramSchema = z.discriminatedUnion('kind', [
    ScreenProgramSchema,
    BuiltInBackgroundSchema
]);
export type SlideProgram = z.infer<typeof SlideProgramSchema>;

/** The screen program a slide runs from the project's code, if its background is one. */
export function screenProgramOf(program: SlideProgram | undefined): ScreenProgram | undefined {
    return program?.kind === 'slide' ? program : undefined;
}
const slideMeta = z.object({
    id: z.string(),
    order: z.number(),
    name: z.string(),
    program: SlideProgramSchema.optional()
});
export const slideIntent = z.object({
    names: z.array(z.string()),
    order: z.boolean(),
    bindings: z
        .array(
            z.object({
                id: z.string(),
                before: SlideProgramSchema.nullable(),
                after: SlideProgramSchema.nullable()
            })
        )
        .optional()
});
export type SlideIntent = z.infer<typeof slideIntent>;
/** Why a bind_wall changed nothing (GAL-20, GAL-23). */
export const BindWallFailureSchema = z.enum([
    'not_allowed',
    'signage_owned',
    'unknown_wall',
    'invalid_slide',
    'invalid_commit',
    'invalid_stage',
    'stale_binding',
    'layout_mismatch',
    'bind_failed',
    // A Gallery asked the Gallery presenting on its wall (flow review #12).
    'room_kept',
    'no_answer',
    'replaced'
]);
export type BindWallFailure = z.infer<typeof BindWallFailureSchema>;

export const GSMessageSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('server_hello'),
        commit: z.string(),
        builtAt: z.string()
    }),
    z.discriminatedUnion('specimen', [
        HelloMessageBaseSchema.extend({
            type: z.literal('hello'),
            specimen: z.literal('wall'),
            wallId: z.string(),
            col: z.number(),
            row: z.number(),
            devicePublicKey: z.string().optional()
        }),
        HelloMessageBaseSchema.extend({
            type: z.literal('hello'),
            specimen: z.literal('controller'),
            wallId: z.string(),
            devicePublicKey: z.string().optional()
        }),
        HelloMessageBaseSchema.extend({
            type: z.literal('hello'),
            specimen: z.literal('editor')
        }),
        HelloMessageBaseSchema.extend({
            type: z.literal('hello'),
            specimen: z.literal('gallery'),
            wallId: z.string().optional(),
            devicePublicKey: z.string().optional()
        })
    ]),
    z.object({
        type: z.literal('hello_challenge'),
        nonce: z.string()
    }),
    z.object({
        type: z.literal('hello_auth'),
        proof: z
            .object({
                signature: z.string().optional(),
                portalToken: z.string().optional()
            })
            .refine(
                (proof) =>
                    (typeof proof.signature === 'string' && proof.signature.length > 0) ||
                    (typeof proof.portalToken === 'string' && proof.portalToken.length > 0),
                { message: 'hello_auth.proof requires at least one auth credential' }
            )
    }),
    z.object({
        type: z.literal('hello_authenticated')
    }),
    z.object({
        type: z.literal('auth_denied'),
        reason: z
            .enum(['missing_session', 'device_revoked', 'wall_assignment_mismatch', 'editing_held'])
            .optional()
    }),
    z.object({
        type: z.literal('switch_scope'),
        historyId: z.string().uuid().optional(),
        projectId: z.string(),
        commitId: z.string(),
        slideId: z.string()
    }),
    z.object({
        type: z.literal('hydrate'),
        identities: z.record(z.string(), z.string()).optional(),
        retired: z.array(z.number()).optional(),
        programPreview: z.boolean().optional(),
        navigation: z
            .object({ launchId: z.string(), sequence: z.number(), effectiveAt: z.number() })
            .optional(),
        program: SlideProgramSchema.optional(),
        layers: LayerSchema.array(),
        projectId: z.string().optional(),
        commitId: z.string().optional(),
        slideId: z.string().optional(),
        layout: StageLayoutSchema.optional(),
        customRender: z
            .object({
                url: z.string(),
                compat: z.boolean().default(false),
                proxy: z.boolean().default(false)
            })
            .optional(),
        boundSource: z.enum(['live', 'gallery', 'signage']).optional()
    }),
    z.object({ type: z.literal('rehydrate_please') }),
    z.object({
        type: z.literal('transform_history'),
        target: z.enum(['canvas', 'slides']).optional(),
        direction: z.enum(['undo', 'redo']),
        projectId: z.string(),
        commitId: z.string(),
        slideId: z.string()
    }),
    z.object({
        type: z.literal('transform_history_notice'),
        reason: z.enum(['empty', 'conflict'])
    }),
    z.object({
        type: z.literal('upsert_layer'),
        entityId: z.string().optional(),
        gesture: z.string().uuid().optional(),
        origin: z.string().regex(/^(editor|controller|yjs):[a-z0-9_]+$/),
        layer: LayerSchema,
        /** Set when creating a layer, to correlate the persistence acknowledgement. */
        fields: z.array(z.string().max(128)).max(128).optional(),
        createRequestId: z.string().optional()
    }),
    z.object({
        /**
         * Sent back to the originating editor once a newly created layer has
         * been written to the commit, so a failed write surfaces instead of
         * leaving a layer that looks saved but is not.
         */
        type: z.literal('layer_create_response'),
        entityId: z.string().optional(),
        createRequestId: z.string(),
        numericId: z.number(),
        success: z.boolean(),
        error: z.string().optional()
    }),
    z.object({
        /** Editor → server: remember a colour the user picked. */
        type: z.literal('record_colour'),
        colour: z.string()
    }),
    z.object({
        /**
         * Server → editors: durable project-scoped state. Sent on join and
         * whenever it changes. Carries no ephemeral data — presence and counts
         * have their own messages so they cannot drive persistence.
         */
        type: z.literal('project_context'),
        projectId: z.string(),
        recentColours: z.array(z.string())
    }),
    z.object({
        type: z.literal('delete_layer'),
        entityId: z.string().optional(),
        gesture: z.string().uuid().optional(),
        numericId: z.number(),
        origin: z
            .string()
            .regex(/^(editor|controller|yjs):[a-z0-9_]+$/)
            .optional()
    }),
    z.object({
        type: z.literal('video_play'),
        numericId: z.number(),
        issuedAt: z.number().optional()
    }),
    z.object({
        type: z.literal('video_pause'),
        numericId: z.number(),
        issuedAt: z.number().optional()
    }),
    z.object({
        type: z.literal('video_seek'),
        numericId: z.number(),
        mediaTime: z.number(),
        issuedAt: z.number().optional(),
        playback: LayerPlaybackStateSchema.optional()
    }),
    z.object({
        type: z.literal('video_sync'),
        numericId: z.number(),
        playback: LayerPlaybackStateSchema
    }),
    z.object({
        type: z.literal('processing_progress'),
        numericId: z.number(),
        progress: z.number()
    }),
    z.object({ type: z.literal('clear_stage') }),
    z.object({ type: z.literal('ping') }),
    z.object({ type: z.literal('pong'), t0: z.number(), t1: z.number(), t2: z.number() }),
    z.object({
        type: z.literal('reboot'),
        immediate: z.boolean().optional(),
        /** The Gallery's own wall, for its *Refresh* (decision 94). */
        wallId: z.string().optional()
    }),
    z.object({
        type: z.literal('stage_save'),
        requestId: z.string().optional(),
        message: z.string(),
        isAutoSave: z.boolean().optional()
    }),
    z.object({
        type: z.literal('stage_save_response'),
        requestId: z.string().optional(),
        success: z.boolean(),
        commitId: z.string().optional(),
        error: z.string().optional()
    }),
    z.object({ type: z.literal('stage_dirty') }),
    z.object({ type: z.literal('leave_scope') }),
    z.object({
        type: z.literal('pointer'),
        // Stage-logical coordinates, so peers at different zoom levels agree.
        x: z.number(),
        y: z.number(),
        // Stamped by the bus on relay; clients never send these.
        peerId: z.string().optional(),
        email: z.string().optional()
    }),
    z.object({
        type: z.literal('bind_wall'),
        requestId: z.string(),
        wallId: z.string(),
        projectId: z.string(),
        commitId: z.string(),
        slideId: z.string()
    }),
    // GAL-20: the outcome of one bind_wall, to its sender only. wall_binding_changed still
    // confirms the binding to everyone.
    z.object({
        type: z.literal('bind_wall_result'),
        requestId: z.string(),
        wallId: z.string(),
        ok: z.boolean(),
        reason: BindWallFailureSchema.optional()
    }),
    z.object({ type: z.literal('unbind_wall'), wallId: z.string() }),
    z.object({
        type: z.literal('wall_binding_status'),
        wallId: z.string(),
        bound: z.boolean(),
        projectId: z.string().optional(),
        commitId: z.string().optional(),
        slideId: z.string().optional(),
        customRenderUrl: z.string().nullish(),
        boundSource: z.enum(['live', 'gallery', 'signage']).optional()
    }),
    z.object({
        type: z.literal('wall_node_count'),
        wallId: z.string(),
        connectedNodes: z.number()
    }),
    z.object({ type: z.literal('seed_scope'), layers: LayerSchema.array() }),
    z.object({
        type: z.literal('slide_update_response'),
        requestId: z.string(),
        success: z.boolean()
    }),
    z.object({
        type: z.literal('update_slides'),
        intent: slideIntent.optional(),
        requestId: z.string().optional(),
        createSlideId: z.string().optional(),
        createSlideIds: z.array(z.string()).optional(),
        commitId: z.string(),
        slides: z.array(slideMeta)
    }),
    z.object({
        type: z.literal('slides_updated'),
        revision: z.number().optional(),
        commitId: z.string(),
        slides: z.array(slideMeta)
    }),
    z.object({
        type: z.literal('asset_added'),
        projectId: z.string(),
        asset: z.object({
            id: z.string(),
            name: z.string(),
            url: z.string(),
            size: z.number(),
            mimeType: z.string().optional(),
            blurhash: z.string().optional(),
            previewUrl: z.string().optional(),
            deepZoom: ImageDeepZoomAsset.optional(),
            sizes: OptionalSizesSchema,
            createdAt: z.string(),
            createdBy: z.string()
        })
    }),
    z.object({
        type: z.literal('gallery_state'),
        wallId: z.string().optional(),
        layout: StageLayoutSchema.optional(),
        walls: z.array(
            z.object({
                wallId: z.string(),
                connectedNodes: z.number(),
                bound: z.boolean(),
                projectId: z.string().optional(),
                commitId: z.string().optional(),
                slideId: z.string().optional(),
                source: z.enum(['live', 'gallery', 'signage']).optional()
            })
        ),
        publishedProjects: z.array(
            z.object({
                projectId: z.string(),
                publishedCommitId: z.string().nullable().optional()
            })
        )
    }),
    z.object({
        type: z.literal('request_bind_wall'),
        requestId: z.string(),
        wallId: z.string(),
        projectId: z.string(),
        commitId: z.string(),
        slideId: z.string()
    }),
    z.object({
        type: z.literal('bind_override_requested'),
        requestId: z.string(),
        wallId: z.string(),
        projectId: z.string(),
        commitId: z.string(),
        slideId: z.string(),
        /** Time left on the request when sent; the device counts down from its arrival (GAL-45). */
        remainingMs: z.number().int().nonnegative(),
        /** What would replace the presentation: Studio's live draft or another Gallery's choice. */
        source: z.enum(['live', 'gallery']),
        requesterName: z.string().min(1).optional()
    }),
    z.object({
        type: z.literal('bind_override_pending'),
        requestId: z.string(),
        wallId: z.string(),
        /** Time left on the request when sent; counted down from its arrival. */
        remainingMs: z.number().int().nonnegative(),
        /** The room's Galleries (20 s), or an operator for a signage wall (30 minutes). */
        approver: z.enum(['room', 'operator']),
        /** The signage loop a takeover interrupts. */
        loopName: z.string().optional()
    }),
    z.object({
        type: z.literal('withdraw_bind_request'),
        requestId: z.string(),
        wallId: z.string()
    }),
    z.object({
        type: z.literal('bind_override_decision'),
        requestId: z.string(),
        wallId: z.string(),
        allow: z.boolean()
    }),
    z.object({
        type: z.literal('bind_override_result'),
        requestId: z.string(),
        wallId: z.string(),
        allow: z.boolean(),
        reason: z
            .enum([
                'approved',
                'denied',
                'timeout',
                'withdrawn',
                'not_required',
                'no_gallery',
                'invalid',
                'unknown_wall'
            ])
            .optional()
    }),
    z.object({
        type: z.literal('wall_binding_changed'),
        revision: z.number().optional(),
        wallId: z.string(),
        bound: z.boolean(),
        projectId: z.string().optional(),
        commitId: z.string().optional(),
        slideId: z.string().optional(),
        source: z.enum(['live', 'gallery', 'signage']).optional()
    }),
    z.object({
        type: z.literal('wall_unbound'),
        wallId: z.string()
    }),
    z.object({
        type: z.literal('projects_changed'),
        projectId: z.string().optional()
    }),
    z.object({
        type: z.literal('device_enrollment'),
        id: z.string()
    })
]);

export type GSMessage = z.infer<typeof GSMessageSchema>;

// ── Client-side extended layer types ─────────────────────────────────────────

export type LayerWithWallComponentState = Layer & { el?: HTMLElement; visible?: boolean };

export type LayerWithWallEngineState = LayerWithWallComponentState & {
    startPos: LayerPositionState;
    targetPos: LayerPositionState;
    animStartTime: number;
    animDuration: number;
};

export type LayerWithEditorState = Layer & {
    progress?: number;
    mediaProgress?: number;
    isUploading?: boolean;
};

// ── Scope utilities ──────────────────────────────────────────────────────────

/** Human-readable scope label for logging and client display */
export function makeScopeLabel(projectId: string, commitId: string, slideId: string): string {
    return `e:${projectId}:${commitId}:${slideId}`;
}

export interface ScopeState {
    program?: SlideProgram;
    retired?: boolean;
    layers: Map<number, Layer>;
    projectId: string;
    commitId: string;
    slideId: string;
    stageId?: string;
    layout: StageLayout;
    dirty: boolean;
    /**
     * Incremented on every mutation. A persist records the revision it covers so
     * an edit landing mid-write is not mistakenly marked as saved.
     */
    mutationRevision?: number;
    /** Cached JSON payload for hydrate messages. Invalidated on any layer mutation. */
    hydrateCache: string | null;
    /** Optional custom render URL from the project configuration. */
    customRenderUrl?: string;
    /** Whether the custom render URL should be displayed in compatibility mode. */
    customRenderCompat?: boolean;
    /** Whether custom render should be loaded via the built-in proxy. */
    customRenderProxy?: boolean;
}

export interface Slide {
    program?: SlideProgram;
    id: string;
    order: number;
    name: string;
}
