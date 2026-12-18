import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { grownTextConfig } from '~/lib/textLayerGeometry';
import { TEXT_BASE_STYLE } from '~/lib/textRenderConfig';

/**
 * How tall the document actually is, in layer pixels.
 *
 * `scrollHeight` cannot answer this: the content editable is stretched to fill
 * the layer box, so it never reports less than the box it sits in. Block
 * children are measured instead, through `offsetTop`/`offsetHeight` rather than
 * bounding rects — the editor renders under a CSS scale that rects would fold
 * into the number, while offsets stay in layout pixels.
 */
export function measureDocumentHeight(editorInput: HTMLElement): number {
    const styles = window.getComputedStyle(editorInput);
    const paddingBottom = Number.parseFloat(styles.paddingBottom) || 0;

    let contentBottom = 0;
    let measuredAny = false;
    for (const child of Array.from(editorInput.children)) {
        if (!(child instanceof HTMLElement)) continue;
        // `offsetTop` already carries the container's top padding and every
        // preceding sibling's margin; only the trailing margin is left to add.
        const marginBottom = Number.parseFloat(window.getComputedStyle(child).marginBottom) || 0;
        contentBottom = Math.max(
            contentBottom,
            child.offsetTop + child.offsetHeight + marginBottom
        );
        measuredAny = true;
    }

    if (!measuredAny) return Math.round(editorInput.scrollHeight);
    return Math.round(contentBottom + paddingBottom);
}

/** Grows a text layer to its measured content height and broadcasts the change. */
export function growTextLayer(layerId: number, contentHeight: number, origin: string) {
    // Read through, rather than a subscription: callers run from callbacks and
    // need the config as it stands at that moment.
    const layer = useEditorStore.getState().layers.get(layerId);
    if (!layer || layer.type !== 'text') return;
    const config = grownTextConfig(layer.config, contentHeight);
    if (!config) return;
    useEditorStore.getState().updateLayerConfig(layer.numericId, config);
    EditorEngine.getInstance().sendJSON({
        type: 'upsert_layer',
        origin,
        layer: { ...layer, config }
    });
}

/**
 * Fits a text layer that has not been opened in the editor yet (pasted text): its HTML is laid out
 * the way the wall draws it, at the box's width, and measured as the editor measures its document.
 */
export function fitTextLayerToContent(layerId: number, origin: string) {
    if (typeof document === 'undefined') return;
    const layer = useEditorStore.getState().layers.get(layerId);
    if (!layer || layer.type !== 'text') return;
    const host = document.createElement('div');
    Object.assign(host.style, TEXT_BASE_STYLE, {
        position: 'absolute',
        left: '-100000px',
        top: '0',
        visibility: 'hidden',
        width: `${layer.config.width}px`
    });
    host.innerHTML = layer.textHtml;
    document.body.append(host);
    try {
        growTextLayer(layerId, measureDocumentHeight(host), origin);
    } finally {
        host.remove();
    }
}
