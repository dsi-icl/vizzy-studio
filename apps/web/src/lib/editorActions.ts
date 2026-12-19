import {
    AlignBottomSimpleIcon,
    AlignCenterHorizontalSimpleIcon,
    AlignCenterVerticalSimpleIcon,
    AlignLeftSimpleIcon,
    AlignRightSimpleIcon,
    AlignTopSimpleIcon,
    ArrowDownIcon,
    ArrowLineDownIcon,
    ArrowLineUpIcon,
    ArrowUpIcon,
    CircleIcon,
    ClipboardTextIcon,
    CodeIcon,
    CopyIcon,
    CopySimpleIcon,
    CursorIcon,
    EraserIcon,
    EyeIcon,
    EyeSlashIcon,
    GlobeSimpleIcon,
    GridNineIcon,
    ImageIcon,
    ImagesIcon,
    LockIcon,
    LockOpenIcon,
    MagnetIcon,
    MapTrifoldIcon,
    PaintBucketIcon,
    PencilSimpleIcon,
    RectangleIcon,
    ScissorsIcon,
    SelectionAllIcon,
    SwapIcon,
    TagIcon,
    TextTIcon,
    TrashIcon,
    type Icon
} from '@phosphor-icons/react';

import { showInspector } from '~/components/editor/inspectorPanel';

import {
    choosePaste,
    readSystemClipboard,
    uploadPastedImages,
    type Point,
    type SystemClipboard
} from './editorPaste';
import { useEditorRequests } from './editorRequests';
import { resolveSelectedLayers } from './editorSelection';
import { useEditorStore } from './editorStore';
import type { EditorState } from './editorStore.types';
import { useMediaReveal } from './mediaReveal';
import { sourceEntryOf } from './sourceRequest';
import { editLink } from './studioLinks';
import { fitTextLayerToContent } from './textLayerFit';
import type { LayerWithEditorState } from './types';

/**
 * The editor's one action registry (decision 89): the tool row, the inspector, the keys, the
 * Layers row menu and the slide menu all run these, so each command has one label, icon, key and
 * implementation.
 */
export type ActionTarget = {
    /** Wall pixels, for actions that place something (paste, add here). */
    at?: Point;
    /** The slide a slide row's menu acts on. */
    slide?: string;
    /** Opens an address; given where an action changes the page (Edit code, deleting a slide). */
    navigate?: (link: StudioLink) => void;
};

/** An address in the Studio, as the router's `navigate` takes it. */
export type StudioLink =
    | ReturnType<typeof editLink>
    | {
          to: '/quarry/editor/$projectId/$commitId/$slideId';
          params: { projectId: string; commitId: string; slideId: string };
          search: true;
          replace: true;
      };

export interface EditorAction {
    label: string | ((s: EditorState) => string);
    /** Shown beside the item, as the platform writes it. */
    shortcut?: string;
    /** Keys that run it from the editor (lower case; `mod` is ⌘ or Ctrl). */
    keys?: string[];
    icon: Icon | ((s: EditorState) => Icon);
    destructive?: boolean;
    /** Whether the action applies now; menus omit what does not. */
    available?: (s: EditorState, target: ActionTarget) => boolean;
    run: (s: EditorState, target: ActionTarget) => void;
}

const selected = (s: EditorState) =>
    resolveSelectedLayers(s.layers, s.selectedLayerIds, { excludeLocked: false });
const single = (s: EditorState): LayerWithEditorState | undefined => {
    const layers = selected(s);
    return layers.length === 1 ? layers[0] : undefined;
};
const some = (s: EditorState) => s.selectedLayerIds.length > 0;
const several = (s: EditorState) => selected(s).length > 1;

/** Runs `add` with its new layer centred on `at`, then puts the insertion point back. */
function placeAt(s: EditorState, at: Point | undefined, add: () => void) {
    if (!at) return add();
    const before = s.insertionCenter;
    s.setInsertionCenter(at.x, at.y);
    try {
        add();
    } finally {
        useEditorStore.getState().setInsertionCenter(before.x, before.y);
    }
}

/** Pastes what the clipboards hold (see `choosePaste`), at `at` or cascading from the copy. */
export function pasteInto(clip: SystemClipboard | null, at?: Point) {
    const s = useEditorStore.getState();
    const clipboard =
        s.layerClipboard && s.layerClipboard.projectId === s.projectId ? s.layerClipboard : null;
    switch (choosePaste(clip, clipboard)) {
        case 'images':
            return uploadPastedImages(clip!.images, at);
        case 'layers':
            return s.pasteLayers(at).length > 0;
        case 'text':
            placeAt(s, at, () => s.addTextLayer(clip!.text.trim()));
            // Long text wraps past the default box; grow it now, as the text editor would.
            fitTextLayerToContent(
                Number(useEditorStore.getState().selectedLayerIds[0]),
                'editor:paste_text'
            );
            return true;
        default:
            return false;
    }
}

const slideOf = (s: EditorState, id: string | undefined) => s.slides.find((x) => x.id === id);
const sortedSlides = (s: EditorState) => [...s.slides].sort((a, b) => a.order - b.order);
const slidePlace = (s: EditorState, id: string | undefined) =>
    sortedSlides(s).findIndex((x) => x.id === id);

function moveSlide(s: EditorState, id: string, by: -1 | 1) {
    const next = sortedSlides(s);
    const i = next.findIndex((x) => x.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    s.reorderSlides(next);
}

/** Deletes a slide; deleting the open one opens the first that is left. */
async function deleteSlide(s: EditorState, id: string, navigate: ActionTarget['navigate']) {
    const wasOpen = s.activeSlideId === id;
    await s.deleteSlide(id);
    if (!wasOpen) return;
    const { slides, commitId, projectId, switchSlide } = useEditorStore.getState();
    const next = slides[0];
    if (!next || !projectId || !commitId) return;
    void switchSlide(next.id);
    navigate?.({
        to: '/quarry/editor/$projectId/$commitId/$slideId',
        params: { projectId, commitId, slideId: next.id },
        search: true,
        replace: true
    });
}

const ALIGN = {
    'align-left': ['Align left edges', AlignLeftSimpleIcon, 'left'],
    'align-centre-horizontal': [
        'Align centres across',
        AlignCenterHorizontalSimpleIcon,
        'center-horizontal'
    ],
    'align-right': ['Align right edges', AlignRightSimpleIcon, 'right'],
    'align-top': ['Align top edges', AlignTopSimpleIcon, 'top'],
    'align-centre-vertical': ['Align middles', AlignCenterVerticalSimpleIcon, 'center-vertical'],
    'align-bottom': ['Align bottom edges', AlignBottomSimpleIcon, 'bottom']
} as const;

const alignActions = Object.fromEntries(
    Object.entries(ALIGN).map(([id, [label, icon, mode]]) => [
        id,
        {
            label,
            icon,
            available: several,
            run: (s) => s.alignSelectedLayers(mode)
        } satisfies EditorAction
    ])
) as unknown as Record<keyof typeof ALIGN, EditorAction>;

export const editorActions = {
    // ── Tools (tool row and their keys) ──
    select: {
        label: 'Select',
        keys: ['v'],
        shortcut: 'V',
        icon: CursorIcon,
        run: (s) => s.selectTool()
    },
    'add-text': {
        label: 'Text',
        keys: ['t'],
        shortcut: 'T',
        icon: TextTIcon,
        run: (s, { at }) => (at ? placeAt(s, at, () => s.addTextLayer()) : s.armPlacement('text'))
    },
    'add-rectangle': {
        label: 'Rectangle',
        keys: ['r'],
        shortcut: 'R',
        icon: RectangleIcon,
        run: (s, { at }) =>
            at ? placeAt(s, at, () => s.addShapeLayer('rectangle')) : s.armPlacement('rectangle')
    },
    'add-oval': {
        label: 'Oval',
        keys: ['o'],
        shortcut: 'O',
        icon: CircleIcon,
        run: (s, { at }) =>
            at ? placeAt(s, at, () => s.addShapeLayer('oval')) : s.armPlacement('oval')
    },
    draw: {
        label: 'Draw',
        keys: ['p'],
        shortcut: 'P',
        icon: PencilSimpleIcon,
        run: (s) => s.toggleDrawing()
    },
    erase: {
        label: 'Eraser',
        keys: ['e'],
        shortcut: 'E',
        icon: EraserIcon,
        available: (s) => {
            const layer = single(s);
            return layer?.type === 'line' && !layer.config.locked;
        },
        run: (s) => s.setErasing(!s.isErasing)
    },
    media: {
        label: 'Media',
        keys: ['m'],
        shortcut: 'M',
        icon: ImageIcon,
        run: (s) => {
            showInspector();
            s.setInspectorTab('media');
        }
    },
    'add-web': {
        label: 'Web page',
        keys: ['w'],
        shortcut: 'W',
        icon: GlobeSimpleIcon,
        run: (s, { at }) => placeAt(s, at, () => s.addWebLayer())
    },
    'add-map': {
        label: 'Map',
        icon: MapTrifoldIcon,
        run: (s, { at }) => placeAt(s, at, () => s.addMapLayer())
    },
    snap: { label: 'Snap', icon: MagnetIcon, run: (s) => s.toggleSnapping() },
    grid: {
        label: 'Grid',
        keys: ['g'],
        shortcut: 'G',
        icon: GridNineIcon,
        run: (s) => s.toggleGrid()
    },

    // ── Clipboard ──
    cut: {
        label: 'Cut',
        keys: ['mod+x'],
        shortcut: '⌘X',
        icon: ScissorsIcon,
        available: some,
        run: (s) => void s.cutSelectedLayers()
    },
    copy: {
        label: 'Copy',
        keys: ['mod+c'],
        shortcut: '⌘C',
        icon: CopyIcon,
        available: some,
        run: (s) => void s.copySelectedLayers()
    },
    // ⌘V arrives as a paste event, which can read the system clipboard without asking.
    paste: {
        label: 'Paste',
        shortcut: '⌘V',
        icon: ClipboardTextIcon,
        run: (_s, { at }) => void readSystemClipboard().then((clip) => pasteInto(clip, at))
    },
    duplicate: {
        label: 'Duplicate',
        keys: ['mod+d'],
        shortcut: '⌘D',
        icon: CopySimpleIcon,
        available: some,
        run: (s) => void s.duplicateSelectedLayers()
    },
    delete: {
        label: 'Delete',
        keys: ['delete', 'backspace'],
        shortcut: '⌫',
        icon: TrashIcon,
        destructive: true,
        available: some,
        run: (s) => s.deleteSelectedLayer()
    },
    'select-all': {
        label: 'Select all',
        keys: ['mod+a'],
        shortcut: '⌘A',
        icon: SelectionAllIcon,
        available: (s) => s.layers.size > 0,
        run: (s) => s.selectAllLayers()
    },

    // ── Arrange ──
    'bring-to-front': {
        label: 'Bring to front',
        keys: ['mod+shift+]'],
        shortcut: '⇧⌘]',
        icon: ArrowLineUpIcon,
        available: some,
        run: (s) => s.bringToFront()
    },
    'bring-forward': {
        label: 'Bring forward',
        keys: ['mod+]'],
        shortcut: '⌘]',
        icon: ArrowUpIcon,
        available: some,
        run: (s) => s.bringForward()
    },
    'send-backward': {
        label: 'Send backward',
        keys: ['mod+['],
        shortcut: '⌘[',
        icon: ArrowDownIcon,
        available: some,
        run: (s) => s.sendBackward()
    },
    'send-to-back': {
        label: 'Send to back',
        keys: ['mod+shift+['],
        shortcut: '⇧⌘[',
        icon: ArrowLineDownIcon,
        available: some,
        run: (s) => s.sendToBack()
    },
    ...alignActions,
    'distribute-horizontal': {
        label: 'Distribute across',
        icon: AlignCenterHorizontalSimpleIcon,
        available: (s) => selected(s).length > 2,
        run: (s) => s.distributeSelectedLayers('horizontal')
    },
    'distribute-vertical': {
        label: 'Distribute down',
        icon: AlignCenterVerticalSimpleIcon,
        available: (s) => selected(s).length > 2,
        run: (s) => s.distributeSelectedLayers('vertical')
    },

    // ── State ──
    lock: {
        label: (s: EditorState) => (selected(s).every((l) => l.config.locked) ? 'Unlock' : 'Lock'),
        keys: ['mod+shift+l'],
        shortcut: '⇧⌘L',
        icon: (s: EditorState) =>
            selected(s).every((l) => l.config.locked) ? LockOpenIcon : LockIcon,
        available: some,
        run: (s) => {
            const layers = selected(s);
            const lock = !layers.every((l) => l.config.locked);
            for (const l of layers) if (!!l.config.locked !== lock) s.toggleLayerLock(l.numericId);
        }
    },
    hide: {
        label: (s: EditorState) => (selected(s).every((l) => !l.config.visible) ? 'Show' : 'Hide'),
        keys: ['mod+shift+h'],
        shortcut: '⇧⌘H',
        icon: (s: EditorState) =>
            selected(s).every((l) => !l.config.visible) ? EyeIcon : EyeSlashIcon,
        available: some,
        run: (s) => {
            const layers = selected(s);
            const hide = !layers.every((l) => !l.config.visible);
            for (const l of layers)
                if (l.config.visible === hide) s.toggleLayerVisibility(l.numericId);
        }
    },
    rename: {
        label: 'Rename…',
        icon: TagIcon,
        available: (s) => !!single(s),
        run: (s) => useEditorRequests.setState({ rename: single(s)!.numericId })
    },

    // ── One kind of layer ──
    'edit-text': {
        label: 'Edit text',
        icon: PencilSimpleIcon,
        available: (s) => {
            const layer = single(s);
            return layer?.type === 'text' && !layer.config.locked;
        },
        run: (s) => s.startTextEditing(single(s)!.numericId)
    },
    'replace-media': {
        label: 'Replace…',
        icon: SwapIcon,
        available: (s) => {
            const layer = single(s);
            return (
                (layer?.type === 'image' || layer?.type === 'video') &&
                !layer.isUploading &&
                !layer.config.locked
            );
        },
        run: (s) => useEditorRequests.setState({ replace: single(s)!.numericId })
    },
    'show-in-media': {
        label: 'Show in Media',
        icon: ImagesIcon,
        available: (s) => {
            const layer = single(s);
            return layer?.type === 'image' || layer?.type === 'video';
        },
        run: (s) => {
            const layer = single(s);
            if (layer?.type !== 'image' && layer?.type !== 'video') return;
            showInspector();
            s.setInspectorTab('media');
            useMediaReveal.getState().reveal(layer.url, layer.name ?? undefined);
        }
    },
    'edit-code': {
        label: 'Edit code',
        icon: CodeIcon,
        available: (s) => {
            const layer = single(s);
            return !!layer && !!sourceEntryOf(layer) && !!s.projectId;
        },
        run: (s, { navigate }) => {
            const entry = sourceEntryOf(single(s)!);
            if (!entry || !s.projectId || !navigate) return;
            navigate(
                editLink(
                    s.projectId,
                    'split',
                    {
                        branch: s.workspaceBranch,
                        format: s.stageId ?? undefined,
                        commit: s.commitId ?? undefined,
                        slide: s.activeSlideId ?? undefined
                    },
                    { entry }
                )
            );
        }
    },
    'more-style': {
        label: 'More in the inspector',
        icon: PaintBucketIcon,
        run: (s) => {
            showInspector();
            s.setInspectorTab('element');
        }
    },

    // ── A slide row (Slides panel) ──
    'duplicate-slide': {
        label: 'Duplicate',
        icon: CopySimpleIcon,
        available: (s, { slide }) => !!slideOf(s, slide),
        run: (s, { slide }) => void s.copySlide(slideOf(s, slide)!)
    },
    'rename-slide': {
        label: 'Rename',
        icon: PencilSimpleIcon,
        available: (s, { slide }) => !!slideOf(s, slide),
        run: (_s, { slide }) => useEditorRequests.setState({ renameSlide: slide! })
    },
    'move-slide-earlier': {
        label: 'Move earlier',
        icon: ArrowUpIcon,
        available: (s, { slide }) => slidePlace(s, slide) > 0,
        run: (s, { slide }) => moveSlide(s, slide!, -1)
    },
    'move-slide-later': {
        label: 'Move later',
        icon: ArrowDownIcon,
        available: (s, { slide }) => {
            const i = slidePlace(s, slide);
            return i >= 0 && i < s.slides.length - 1;
        },
        run: (s, { slide }) => moveSlide(s, slide!, 1)
    },
    'delete-slide': {
        label: 'Delete',
        icon: TrashIcon,
        destructive: true,
        available: (s, { slide }) => !!slideOf(s, slide) && s.slides.length > 1,
        run: (s, { slide, navigate }) => void deleteSlide(s, slide!, navigate)
    },

    // ── The slide ──
    background: {
        label: 'Background…',
        icon: ImagesIcon,
        run: (s) => {
            s.deselectAllLayers();
            showInspector();
            s.setInspectorTab('slide');
            requestAnimationFrame(() =>
                document.querySelector<HTMLElement>('[aria-label="Slide background"]')?.focus()
            );
        }
    }
} satisfies Record<string, EditorAction>;

export type ActionId = keyof typeof editorActions;

const registry: Record<ActionId, EditorAction> = editorActions;

export function actionOf(id: ActionId) {
    return registry[id];
}

export function labelOf(id: ActionId, s: EditorState = useEditorStore.getState()) {
    const { label } = registry[id];
    return typeof label === 'function' ? label(s) : label;
}

export function iconOf(id: ActionId, s: EditorState = useEditorStore.getState()) {
    const { icon } = registry[id];
    // Phosphor icons are components objects; a function picks one from the state.
    return typeof icon === 'function' ? (icon as (s: EditorState) => Icon)(s) : icon;
}

export function isAvailable(
    id: ActionId,
    s: EditorState = useEditorStore.getState(),
    target: ActionTarget = {}
) {
    return registry[id].available?.(s, target) ?? true;
}

/** Runs an action if it applies; returns whether it ran. */
export function runAction(id: ActionId, target: ActionTarget = {}) {
    const s = useEditorStore.getState();
    if (!isAvailable(id, s, target)) return false;
    registry[id].run(s, target);
    return true;
}

/** The key as the registry writes it: `mod+shift+]`, `delete`, `t`. */
export function keyOf(
    e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>
) {
    if (e.altKey) return null;
    const mod = e.metaKey || e.ctrlKey;
    let key = e.key.toLowerCase();
    // Shift changes the character on some layouts: ⇧⌘] arrives as }.
    if (key === '}') key = ']';
    if (key === '{') key = '[';
    return (mod ? 'mod+' : '') + (e.shiftKey && (mod || key.length > 1) ? 'shift+' : '') + key;
}

/** The action a key press runs, if any; plain letters only reach tools. */
export function actionForKey(
    e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>
) {
    if (e.shiftKey && !e.metaKey && !e.ctrlKey && e.key.length === 1) return null;
    const key = keyOf(e);
    if (!key) return null;
    for (const [id, action] of Object.entries(registry))
        if (action.keys?.includes(key)) return id as ActionId;
    return null;
}

// ── The slide menu's contents (decision 89) ──

export type MenuEntry =
    | { kind: 'action'; id: ActionId }
    | { kind: 'submenu'; label: string; icon: Icon; items: ActionId[] }
    | { kind: 'style'; style: 'fill' | 'stroke' | 'thickness' | 'dash' }
    | { kind: 'add-here' }
    | { kind: 'toggle'; id: 'snap' | 'grid' };

export type MenuSection = MenuEntry[];

const ARRANGE: ActionId[] = ['bring-to-front', 'bring-forward', 'send-backward', 'send-to-back'];

/** One kind for the whole selection, or null when it mixes kinds. */
function kindOf(layers: readonly LayerWithEditorState[]) {
    const kinds = new Set(
        layers.map((l) => (sourceEntryOf(l) ? 'live' : l.type === 'line' ? 'shape' : l.type))
    );
    return kinds.size === 1 ? [...kinds][0] : null;
}

/**
 * What the slide menu offers for the current selection: what the selected kind can do first, then
 * clipboard, arrange and state; Align and Distribute for several; slide commands on empty stage.
 * Items that do not apply are left out, not greyed.
 */
export function slideMenuFor(s: EditorState): MenuSection[] {
    const layers = selected(s);
    const has = (id: ActionId) => isAvailable(id, s);
    const keep = (entries: MenuEntry[]) => entries.filter((e) => e.kind !== 'action' || has(e.id));
    const action = (id: ActionId): MenuEntry => ({ kind: 'action', id });

    if (!layers.length)
        return (
            [
                keep([action('paste'), action('select-all')]),
                [{ kind: 'add-here' }, action('background')],
                [
                    { kind: 'toggle', id: 'snap' },
                    { kind: 'toggle', id: 'grid' }
                ]
            ] satisfies MenuSection[]
        ).filter((section) => section.length);

    const kind = kindOf(layers);
    const kindItems: MenuEntry[] =
        kind === 'text'
            ? [action('edit-text')]
            : kind === 'shape'
              ? [
                    ...(layers.every((l) => l.type === 'shape')
                        ? [{ kind: 'style', style: 'fill' } as const]
                        : []),
                    { kind: 'style', style: 'stroke' },
                    { kind: 'style', style: 'thickness' },
                    { kind: 'style', style: 'dash' }
                ]
              : kind === 'image' || kind === 'video'
                ? [action('replace-media'), action('show-in-media')]
                : kind === 'live'
                  ? [action('edit-code')]
                  : [];
    const locked = layers.every((l) => l.config.locked);
    return [
        locked ? [] : keep(kindItems),
        keep([
            action('cut'),
            action('copy'),
            action('paste'),
            action('duplicate'),
            action('delete')
        ]),
        keep([
            { kind: 'submenu', label: 'Arrange', icon: ArrowLineUpIcon, items: ARRANGE },
            ...(layers.length > 1
                ? [
                      {
                          kind: 'submenu',
                          label: 'Align',
                          icon: AlignLeftSimpleIcon,
                          items: [
                              ...(Object.keys(ALIGN) as ActionId[]),
                              ...(layers.length > 2
                                  ? (['distribute-horizontal', 'distribute-vertical'] as const)
                                  : [])
                          ]
                      } satisfies MenuEntry
                  ]
                : [])
        ]),
        keep([action('lock'), action('hide'), action('rename')])
    ].filter((section) => section.length);
}

/** The actions `slideMenuFor` lists, flattened, for tests and counting. */
export function slideMenuIds(sections: MenuSection[]) {
    return sections
        .flat()
        .flatMap((entry) =>
            entry.kind === 'action'
                ? [entry.id]
                : entry.kind === 'submenu'
                  ? [entry.label.toLowerCase()]
                  : entry.kind === 'style'
                    ? [entry.style]
                    : entry.kind === 'toggle'
                      ? [entry.id]
                      : ['add-here']
        );
}

/** Wall pixels at the centre of the selection, where the keyboard opens the menu. */
export function selectionCentre(s: EditorState): Point | null {
    const layers = selected(s);
    if (!layers.length) return null;
    const xs = layers.map((l) => l.config.cx);
    const ys = layers.map((l) => l.config.cy);
    return {
        x: (Math.min(...xs) + Math.max(...xs)) / 2,
        y: (Math.min(...ys) + Math.max(...ys)) / 2
    };
}
