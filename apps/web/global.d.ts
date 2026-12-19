import type { ControllerEngine } from '~/lib/controllerEngine';
import type { ControllerStateCreator } from '~/lib/controllerStore';
import type { EditorEngine } from '~/lib/editorEngine';
import type { EditorStateCreator } from '~/lib/editorStore';
import type { GalleryEngine } from '~/lib/galleryEngine';
import type { GalleryStateCreator } from '~/lib/galleryStore';
import type { GSMessage, ScopeKey, ScopeState } from '~/lib/types';
import type { WallEngine } from '~/lib/wallEngine';

export {};

declare global {
    const __APP_COMMIT_SHA__: string;
    const __APP_BUILD_TIMESTAMP__: string;

    interface Window {
        __CONTROLLER_ENGINE__?: ControllerEngine;
        __EDITOR_ENGINE__?: EditorEngine;
        __WALL_ENGINE__?: WallEngine;
        __GALLERY_ENGINE__?: GalleryEngine;
        __CONTROLLER_RELOADING__?: boolean;
        __EDITOR_RELOADING__?: boolean;
        __WALL_RELOADING__?: boolean;
        __EDITOR_STORE__?: EditorStateCreator;
        __CONTROLLER_STORE__?: ControllerStateCreator;
        __GALLERY_STORE__?: GalleryStateCreator;
    }

    namespace NodeJS {
        interface Process {
            __SCOPED_STAGE_STATE__?: Map<ScopeKey, ScopeState>;
            __BROADCAST_EDITORS__?: (data: GSMessage) => void;
            __BROADCAST_ASSET_ADDED__?: (projectId: string, asset: Record<string, unknown>) => void;
            __BROADCAST_WALL_BINDING_CHANGED__?: (wallId: string) => void;
            __BROADCAST_PROJECTS_CHANGED__?: (projectId?: string) => void;
            __SIGNAGE_CONFIG_CHANGED__?: (slideshowId?: string) => void;
            __SIGNAGE_IS_TARGET_WALL__?: (wallId: string) => boolean;
            /** False when no gateway holds the request any more. */
            __SIGNAGE_TAKEOVER_DECIDED__?: (decision: {
                wallId: string;
                requestId: string;
                allow: boolean;
                gateway: string;
            }) => boolean;
            __BUS_RECOMPUTE_AUTH_CONTEXT__?: (payload: { email?: string }) => Promise<unknown>;
            __YJS_RECOMPUTE_AUTH_CONTEXT__?: (payload: { email?: string }) => Promise<unknown>;
            __DISCONNECT_DEVICE__?: (deviceId: string, local?: boolean) => number;
            __REBOOT_WALL__?: (wallId: string, node?: { c: number; r: number }) => number;
            __REBOOT_DEVICE__?: (deviceId: string, publicKey?: string, local?: boolean) => number;
            __flushVizzyText?: (commitId?: string) => Promise<boolean>;
            /** Open Yjs editor connections on this gateway. */
            __YJS_EDITORS__?: () => number;
            __YJS_UPSERT_LAYER__?: (payload: {
                projectId: string;
                commitId: string;
                slideId: string;
                layerId: number;
                textHtml: string;
                textState?: string;
                textFormat?: number;
            }) => boolean | Promise<boolean>;
            __VSYNC_INTERVAL__?: ReturnType<typeof setInterval>;
            __AUTO_SAVE_INTERVAL__?: ReturnType<typeof setInterval>;
            __REAPER_INTERVAL__?: ReturnType<typeof setInterval>;
            __MEDIA_WORKER_STARTED__?: boolean;
        }
    }
}
