import { CameraIcon, CircleNotchIcon, CodeIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { Switch } from '@repo/ui/components/switch';
import { throttle } from '@tanstack/pacer';
import { Link } from '@tanstack/react-router';
import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import type { LayerWithEditorState } from '~/lib/types';

import { Row } from './editor/AppearanceFields';
import { ElementSettings } from './ElementSettings';
import { editLink } from './StudioShell';

interface WebLayerPanelProps {
    activeLayer: Extract<LayerWithEditorState, { type: 'web' }>;
    projectId: string;
}

export function WebLayerPanel({ activeLayer, projectId }: WebLayerPanelProps) {
    const [webUrl, setWebUrl] = useState(activeLayer.url);
    const [isCapturing, setIsCapturing] = useState(false);
    const branch = useEditorStore((s) => s.workspaceBranch);
    const format = useEditorStore((s) => s.stageId ?? undefined);

    // Keep local webUrl in sync when selection changes to a different web layer
    if (webUrl !== activeLayer.url && !isCapturing) {
        setWebUrl(activeLayer.url);
    }

    const throttledWebUrlBroadcast = useRef(
        throttle(
            (layer: LayerWithEditorState) => {
                const engine = EditorEngine.getInstance();
                engine.sendJSON({ type: 'upsert_layer', origin: 'editor:toolbar_web_url', layer });
                useEditorStore.getState().markDirty();
            },
            { wait: 500 }
        )
    );

    const handleWebUrlChange = useCallback(
        (value: string) => {
            setWebUrl(value);
            const updatedLayer = { ...activeLayer, url: value };
            useEditorStore.setState((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(activeLayer.numericId, updatedLayer);
                return { layers: newLayers };
            });
            throttledWebUrlBroadcast.current(updatedLayer);
        },
        [activeLayer]
    );

    const handleWebProxyToggle = useCallback(() => {
        const updatedLayer = { ...activeLayer, proxy: !activeLayer.proxy };
        useEditorStore.getState().upsertLayer(updatedLayer);
        const engine = EditorEngine.getInstance();
        engine.sendJSON({
            type: 'upsert_layer',
            origin: 'editor:toolbar_web_proxy_toggle',
            layer: updatedLayer
        });
        useEditorStore.getState().markDirty();
    }, [activeLayer]);

    const captureScreenshot = useCallback(async () => {
        if (!activeLayer.url) return;
        setIsCapturing(true);
        try {
            const res = await fetch('/api/web-screenshot', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    projectId,
                    url: activeLayer.url,
                    width: activeLayer.config.width,
                    height: activeLayer.config.height,
                    scale: activeLayer.scale,
                    previousBaseId: activeLayer.stillImage
                        ? activeLayer.stillImage.replace(/\.[^.]+$/, '')
                        : undefined
                })
            });
            if (!res.ok) {
                const payload = (await res.json().catch(() => null)) as { error?: string } | null;
                throw new Error(payload?.error || `Screenshot capture failed (${res.status})`);
            }
            const { filename, blurhash, sizes } = await res.json();
            const updatedLayer = {
                ...activeLayer,
                stillImage: filename,
                stillImageSizes: Array.isArray(sizes) ? sizes : undefined,
                blurhash: blurhash ?? undefined
            };
            useEditorStore.getState().upsertLayer(updatedLayer);
            const engine = EditorEngine.getInstance();
            engine.sendJSON({
                type: 'upsert_layer',
                origin: 'editor:capture_screenshot',
                layer: updatedLayer
            });
            useEditorStore.getState().markDirty();
            toast.success('Screenshot captured');
        } catch (err: unknown) {
            toast.error(err instanceof Error ? err.message : 'Failed to capture screenshot');
        } finally {
            setIsCapturing(false);
        }
    }, [activeLayer, projectId]);

    if (activeLayer.url.startsWith('vizzy:element/'))
        return (
            <div className="flex flex-col gap-2">
                <p className="text-text-2">Shown here as a still. It runs on a wall.</p>
                <div className="flex flex-wrap gap-2">
                    <ElementSettings
                        key={activeLayer.numericId + activeLayer.url}
                        layer={activeLayer}
                        project={projectId}
                    />
                    <Button
                        variant="outline"
                        nativeButton={false}
                        render={<Link {...editLink(projectId, 'split', { branch, format })} />}
                    >
                        <CodeIcon /> Edit source
                    </Button>
                </div>
            </div>
        );
    if (activeLayer.url.startsWith('vizzy:'))
        return (
            <Button
                variant="outline"
                nativeButton={false}
                render={<Link {...editLink(projectId, 'split', { branch, format })} />}
            >
                <CodeIcon /> {activeLayer.url.slice(6)} · Edit source
            </Button>
        );
    return (
        <div className="flex flex-col gap-1">
            <Row label="Address">
                <Input
                    type="url"
                    aria-label="Address"
                    placeholder="https://example.com"
                    value={webUrl}
                    onChange={(e) => handleWebUrlChange(e.target.value)}
                    className="font-mono"
                />
            </Row>
            <Row label="Through Vizzy">
                <Switch
                    aria-label="Load through Vizzy"
                    checked={!!activeLayer.proxy}
                    onCheckedChange={handleWebProxyToggle}
                />
                <span className="text-text-2">
                    {activeLayer.proxy ? 'For pages that refuse to be framed' : 'Off'}
                </span>
            </Row>
            <Row label="Still">
                <Button
                    variant="outline"
                    onClick={captureScreenshot}
                    disabled={!activeLayer.url || isCapturing}
                >
                    {isCapturing ? <CircleNotchIcon className="animate-spin" /> : <CameraIcon />}
                    {activeLayer.stillImage ? 'Capture again' : 'Capture still'}
                </Button>
            </Row>
        </div>
    );
}
