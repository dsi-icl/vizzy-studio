import type { LayerWithEditorState } from './types';

/** A layer's name for people: its text, file name, address or element, else its kind. */
export function layerName(layer: LayerWithEditorState): string {
    switch (layer.type) {
        case 'text':
            return layer.textHtml.replace(/<[^>]*>/g, '').slice(0, 40) || 'Text';
        case 'image':
            return layer.name?.trim() || 'Image';
        case 'video':
            return layer.name?.trim() || 'Video';
        case 'map':
            return 'Map';
        case 'web':
            return layer.url.startsWith('vizzy:')
                ? layer.url.slice(layer.url.indexOf('/') + 1)
                : layer.url || 'Web page';
        case 'shape':
            return layer.shape === 'oval'
                ? 'Oval'
                : layer.shape === 'rectangle'
                  ? 'Rectangle'
                  : 'Shape';
        case 'line':
            return 'Drawn line';
        case 'background':
            return 'Background style';
        default:
            return 'Element';
    }
}

/** A layer's kind, said in the inspector beside its name. */
export function layerKind(layer: LayerWithEditorState): string {
    switch (layer.type) {
        case 'web':
            return layer.url.startsWith('vizzy:') ? 'Live element' : 'Web page';
        case 'line':
            return 'Line';
        case 'shape':
            return 'Shape';
        default:
            return layer.type.charAt(0).toUpperCase() + layer.type.slice(1);
    }
}
