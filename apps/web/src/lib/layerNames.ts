import type { LayerWithEditorState } from './types';

const ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    '#39': "'",
    nbsp: ' '
};

/** Text HTML as read: each tag separates words (paragraphs must not run together), entities decoded. */
function textOf(html: string): string {
    return html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name])
        .replace(/\s+/g, ' ')
        .trim();
}

/** A layer's name for people: its text, file name, address or element, else its kind. */
export function layerName(layer: LayerWithEditorState): string {
    switch (layer.type) {
        case 'text':
            return textOf(layer.textHtml).slice(0, 40) || 'Text';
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
