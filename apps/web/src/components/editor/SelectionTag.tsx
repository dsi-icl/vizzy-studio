import { CodeIcon, ImageIcon, VideoIcon } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { useEditorStore } from '~/lib/editorStore';
import { assetForUrl, useMediaReveal } from '~/lib/mediaReveal';
import { sourceEntryOf, sourceFileOf } from '~/lib/sourceRequest';
import type { LayerWithEditorState } from '~/lib/types';
import { projectAssetsQueryOptions } from '~/server/projects.queries';

import { draftTreeQueryOptions } from '../DraftStills';
import { layerName } from '../LayerItem';
import { useSourceLink } from './editorLink';
import { useInspectorPanel } from './inspectorPanel';

/** What the selection's name tag says and does (decision 85). */
export type SelectionTagContent =
    | { kind: 'source'; label: string; entry: string }
    | { kind: 'media'; label: string; url: string; name?: string }
    | { kind: 'name'; label: string };

export function selectionTagOf(
    layer: LayerWithEditorState,
    files: { entries: readonly { kind: string; name: string; path: string }[] } | undefined,
    assets: readonly { url: string; name: string }[] | undefined
): SelectionTagContent {
    const entry = sourceEntryOf(layer);
    if (entry) {
        const path = files ? sourceFileOf(files.entries, entry) : null;
        return { kind: 'source', label: path?.split('/').pop() ?? layerName(layer), entry };
    }
    if (layer.type === 'image' || layer.type === 'video') {
        const asset = assets ? assetForUrl(assets, layer.url, layer.name) : undefined;
        return {
            kind: 'media',
            label: asset?.name ?? layerName(layer),
            url: layer.url,
            name: layer.name ?? undefined
        };
    }
    return { kind: 'name', label: layerName(layer) };
}

/** Clear of the Transformer's handles (20 px), below its rotation handle (50 px above). */
const GAP = 14;
/** Below this many screen pixels above the frame there is no room for the tag: it goes below. */
const ROOM = GAP + 24;

/**
 * The selected layer's name on its frame, at a constant screen size (decision 85, round-one visual
 * directions B and C). A live element's file opens in Split; a media file is shown in Media.
 */
export function SelectionTag({
    layer,
    scale,
    projectId,
    source
}: {
    layer: LayerWithEditorState;
    /** Stage pixels per wall pixel. */
    scale: number;
    projectId: string;
    source: string;
}) {
    const content = useSelectionTag(layer, projectId, source);
    const { cx, cy, width, height, rotation, scaleX, scaleY } = layer.config;
    // The frame's bounds on screen, rotation included.
    const w = Math.abs(width * (scaleX ?? 1));
    const h = Math.abs(height * (scaleY ?? 1));
    const radians = (rotation * Math.PI) / 180;
    const halfW = (Math.abs(Math.cos(radians)) * w + Math.abs(Math.sin(radians)) * h) / 2;
    const halfH = (Math.abs(Math.sin(radians)) * w + Math.abs(Math.cos(radians)) * h) / 2;
    const left = (cx - halfW) * scale;
    const top = (cy - halfH) * scale;
    const below = top < ROOM;
    return (
        <div
            className="pointer-events-none absolute z-20"
            style={{
                left: Math.max(0, left),
                top: below ? (cy + halfH) * scale + GAP : top - GAP,
                transform: below ? undefined : 'translateY(-100%)'
            }}
        >
            <SelectionTagButton content={content} projectId={projectId} />
        </div>
    );
}

export function useSelectionTag(layer: LayerWithEditorState, projectId: string, source: string) {
    const live = !!sourceEntryOf(layer);
    const media = layer.type === 'image' || layer.type === 'video';
    const { data: tree } = useQuery({ ...draftTreeQueryOptions(source), enabled: live });
    const { data: assets } = useQuery({
        ...projectAssetsQueryOptions(projectId),
        enabled: media
    });
    return selectionTagOf(layer, tree, assets);
}

/** The tag itself; the inspector shows the same control so it is reachable by keyboard. */
export function SelectionTagButton({
    content,
    projectId,
    className = ''
}: {
    content: SelectionTagContent;
    projectId: string;
    className?: string;
}) {
    const inspector = useInspectorPanel();
    const split = useSourceLink(
        projectId,
        content.kind === 'source' ? { entry: content.entry } : null
    );
    const base =
        'pointer-events-auto inline-flex h-6 max-w-72 items-center gap-1.5 rounded-ctl border border-stage-sel bg-stage px-2 text-ui whitespace-nowrap text-on-stage shadow-pop ' +
        className;
    const label = (icon: ReactNode, mono = false) => (
        <>
            {icon}
            <span className={'min-w-0 truncate' + (mono ? ' font-mono' : '')}>{content.label}</span>
        </>
    );
    if (content.kind === 'source')
        return (
            <Link
                {...split}
                aria-label={`Open ${content.label} in Split`}
                title={`Open ${content.label} in Split`}
                className={
                    base + ' hover:bg-surround focus-visible:outline-2 focus-visible:outline-accent'
                }
            >
                {label(<CodeIcon aria-hidden className="shrink-0" />, true)}
            </Link>
        );
    if (content.kind === 'media')
        return (
            <button
                type="button"
                aria-label={`Show ${content.label} in Media`}
                title={`Show ${content.label} in Media`}
                className={
                    base + ' hover:bg-surround focus-visible:outline-2 focus-visible:outline-accent'
                }
                onClick={() => {
                    if (inspector.hidden) inspector.show();
                    useEditorStore.getState().setInspectorTab('media');
                    useMediaReveal.getState().reveal(content.url, content.name);
                }}
            >
                {label(
                    /\.(mp4|mov|webm|mkv|avi)$/i.test(content.label) ? (
                        <VideoIcon aria-hidden className="shrink-0" />
                    ) : (
                        <ImageIcon aria-hidden className="shrink-0" />
                    )
                )}
            </button>
        );
    return <span className={base.replace('pointer-events-auto ', '')}>{label(null)}</span>;
}
