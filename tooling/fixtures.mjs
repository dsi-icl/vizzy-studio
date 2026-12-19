export const HARNESS_IMAGE_DATA_URL = `data:image/svg+xml,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300" viewBox="0 0 600 300">
  <defs>
    <linearGradient id="background" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0ea5e9"/>
      <stop offset="1" stop-color="#7c3aed"/>
    </linearGradient>
  </defs>
  <rect width="600" height="300" rx="36" fill="url(#background)"/>
  <circle cx="92" cy="92" r="42" fill="#f8fafc" fill-opacity=".92"/>
  <path d="M72 92h40M92 72v40" stroke="#0369a1" stroke-width="12" stroke-linecap="round"/>
  <text x="54" y="205" fill="#f8fafc" font-family="Arial, sans-serif" font-size="42" font-weight="700">VIZZY</text>
  <text x="54" y="250" fill="#e0f2fe" font-family="Arial, sans-serif" font-size="25">deterministic render fixture</text>
</svg>
`)}`;

export function layerConfig(cx, cy, width, height, zIndex, extra = {}) {
    return {
        cx,
        cy,
        width,
        height,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex,
        visible: true,
        ...extra
    };
}

export const DEFAULT_HARNESS_STAGE_LAYOUT = {
    columns: 16,
    rows: 4,
    screenWidth: 1920,
    screenHeight: 1080
};

export const MULTI_WALL_STAGE_LAYOUT = {
    columns: 2,
    rows: 2,
    screenWidth: 1920,
    screenHeight: 1080
};

/** @param {import('mongodb').ObjectId | null} [publishedCommitId] */
export function createMainStage(
    headCommitId,
    publishedCommitId = null,
    layout = DEFAULT_HARNESS_STAGE_LAYOUT
) {
    return {
        id: 'main',
        name: 'Main',
        order: 0,
        layout: { ...layout },
        headCommitId,
        publishedCommitId
    };
}

/**
 * A slide's built-in background (decision 88). Fixture slides carry it as their one background,
 * never as a layer.
 */
export function solidBackground(backgroundColor, noiseSeed, colours = {}) {
    return {
        kind: 'builtin',
        style: 'solid',
        backgroundColor,
        atmosphereColor: colours.atmosphere ?? backgroundColor,
        motifColor1: colours.motif1 ?? backgroundColor,
        motifColor2: colours.motif2 ?? backgroundColor,
        noiseSeed,
        speedFactor: 0
    };
}

export const renderingBackground = solidBackground('#081426', 42, {
    atmosphere: '#16213e',
    motif1: '#0ea5e9',
    motif2: '#7c3aed'
});
export const editorWorkflowBackground = solidBackground('#111827', 7);
export const galleryAlternateBackground = solidBackground('#172554', 11);
export const multiWallBackground = solidBackground('#020617', 23);

export function createToolbarTextLayers() {
    return [
        {
            numericId: 1,
            type: 'text',
            config: layerConfig(960, 540, 960, 240, 1),
            textHtml: '<p>Harness focus text</p>'
        }
    ];
}

export function createRenderingLayers() {
    return [
        {
            numericId: 2,
            type: 'shape',
            shape: 'rectangle',
            config: layerConfig(235, 180, 310, 190, 1, { rotation: -6 }),
            fill: '#0f766e',
            strokeColor: '#5eead4',
            strokeDash: [],
            strokeWidth: 8
        },
        {
            numericId: 3,
            type: 'shape',
            shape: 'circle',
            config: layerConfig(585, 178, 168, 168, 2),
            fill: '#f59e0b',
            strokeColor: '#fef3c7',
            strokeDash: [14, 8],
            strokeWidth: 7
        },
        {
            numericId: 4,
            type: 'line',
            config: layerConfig(640, 318, 980, 120, 3),
            line: [150, 335, 360, 285, 560, 345, 790, 275, 1110, 330],
            strokeColor: '#38bdf8',
            strokeDash: [22, 12],
            strokeWidth: 12
        },
        {
            numericId: 5,
            type: 'text',
            config: layerConfig(510, 500, 760, 180, 4, { rotation: 1 }),
            textHtml:
                '<p style="font-size:2.1em;line-height:1.05;color:#f8fafc;text-align:center"><strong>Visual harness</strong></p><p style="font-size:1em;color:#bae6fd;text-align:center">text · shape · image · line</p>',
            textRevision: 1
        },
        {
            numericId: 6,
            type: 'image',
            config: layerConfig(1040, 535, 330, 165, 5, {
                rotation: 5,
                filters: {
                    enabled: true,
                    grayscale: false,
                    invert: false,
                    brightness: 105,
                    contrast: 105,
                    hueRotate: 0,
                    saturation: 110,
                    blur: 0
                }
            }),
            url: HARNESS_IMAGE_DATA_URL
        },
        {
            numericId: 7,
            type: 'web',
            config: layerConfig(1060, 168, 300, 120, 6),
            url: '',
            proxy: false,
            scale: 1
        }
    ];
}

export function createEditorWorkflowLayers() {
    return [
        {
            numericId: 2,
            type: 'shape',
            shape: 'rectangle',
            config: layerConfig(360, 360, 300, 220, 1),
            fill: '#2563eb',
            strokeColor: '#bfdbfe',
            strokeDash: [],
            strokeWidth: 8
        },
        {
            numericId: 3,
            type: 'text',
            config: layerConfig(800, 360, 500, 180, 2),
            textHtml:
                '<p style="font-size:1.8em;color:#f8fafc;text-align:center"><strong>Editable harness layer</strong></p>',
            textRevision: 1
        }
    ];
}

export function createGalleryAlternateLayers() {
    return [
        {
            numericId: 2,
            type: 'shape',
            shape: 'rectangle',
            config: layerConfig(640, 360, 920, 360, 1, { rotation: -2 }),
            fill: '#1d4ed8',
            strokeColor: '#93c5fd',
            strokeDash: [],
            strokeWidth: 10
        },
        {
            numericId: 3,
            type: 'text',
            config: layerConfig(640, 360, 820, 180, 2),
            textHtml:
                '<p style="font-size:2.2em;color:#eff6ff;text-align:center"><strong>Gallery alternate</strong></p>',
            textRevision: 1
        }
    ];
}

export function createMultiWallLayers() {
    return [
        {
            numericId: 2,
            type: 'shape',
            shape: 'rectangle',
            config: layerConfig(1920, 270, 560, 360, 1),
            fill: '#e11d48',
            strokeColor: '#fecdd3',
            strokeDash: [],
            strokeWidth: 8
        },
        {
            numericId: 3,
            type: 'shape',
            shape: 'rectangle',
            config: layerConfig(960, 1080, 560, 400, 2),
            fill: '#16a34a',
            strokeColor: '#bbf7d0',
            strokeDash: [18, 10],
            strokeWidth: 8
        },
        {
            numericId: 4,
            type: 'shape',
            shape: 'rectangle',
            config: layerConfig(1920, 1080, 720, 520, 3),
            fill: '#2563eb',
            strokeColor: '#bfdbfe',
            strokeDash: [],
            strokeWidth: 10
        },
        {
            numericId: 5,
            type: 'shape',
            shape: 'rectangle',
            config: layerConfig(1920, 1080, 360, 260, 4, { rotation: 8 }),
            fill: '#facc15',
            strokeColor: '#fef9c3',
            strokeDash: [],
            strokeWidth: 8
        },
        {
            numericId: 6,
            type: 'text',
            config: layerConfig(1920, 1755, 1120, 180, 5),
            textHtml:
                '<p style="font-size:1.6em;color:#f8fafc;text-align:center"><strong>VERTICAL SEAM</strong></p>',
            textRevision: 1
        },
        {
            numericId: 7,
            type: 'image',
            config: layerConfig(2880, 540, 600, 360, 6),
            url: HARNESS_IMAGE_DATA_URL
        },
        {
            numericId: 8,
            type: 'web',
            config: layerConfig(510, 1635, 520, 220, 7),
            url: '',
            proxy: false,
            scale: 1
        },
        {
            numericId: 9,
            type: 'line',
            config: layerConfig(1920, 1080, 3360, 1680, 8),
            line: [240, 240, 3600, 1920],
            strokeColor: '#38bdf8',
            strokeDash: [20, 12],
            strokeWidth: 14
        },
        {
            numericId: 10,
            type: 'text',
            config: layerConfig(450, 170, 760, 180, 9),
            textHtml: '<p style="font-size:0.8em;color:#f8fafc"><strong>GRID TOP LEFT</strong></p>',
            textRevision: 1
        },
        {
            numericId: 11,
            type: 'text',
            config: layerConfig(3390, 170, 760, 180, 9),
            textHtml:
                '<p style="font-size:0.8em;color:#f8fafc"><strong>GRID TOP RIGHT</strong></p>',
            textRevision: 1
        },
        {
            numericId: 12,
            type: 'text',
            config: layerConfig(450, 1990, 760, 180, 9),
            textHtml:
                '<p style="font-size:0.8em;color:#f8fafc"><strong>GRID BOTTOM LEFT</strong></p>',
            textRevision: 1
        },
        {
            numericId: 13,
            type: 'text',
            config: layerConfig(3390, 1990, 760, 180, 9),
            textHtml:
                '<p style="font-size:0.8em;color:#f8fafc"><strong>GRID BOTTOM RIGHT</strong></p>',
            textRevision: 1
        }
    ];
}

/** The slide rail fixture's format: two screens side by side, a 2 × 1 wall. */
export const SLIDE_RAIL_STAGE_LAYOUT = {
    columns: 2,
    rows: 1,
    screenWidth: 1920,
    screenHeight: 1080
};

const SLIDE_RAIL_TITLES = [
    'Twelve capitals, one question',
    'Measuring surface heat',
    'Reading the maps',
    'London: surface heat',
    'London: night-time heat',
    'Paris: surface heat',
    'Paris: night-time heat',
    'Berlin: surface heat',
    'Berlin: night-time heat',
    'Madrid: surface heat',
    'Madrid: night-time heat',
    'Rome: surface heat',
    'Rome: night-time heat',
    'Vienna: surface heat',
    'Warsaw: surface heat',
    'Athens: surface heat',
    'Lisbon: surface heat',
    'What cities can do'
];

/**
 * The slide rail fixture's slides: enough to scroll, each with its own colour and a block, the
 * third running a screen program from code as its background.
 */
export function createSlideRailSlides() {
    const colours = ['#0f172a', '#7c2d12', '#14532d', '#1e3a8a', '#581c87', '#713f12'];
    return SLIDE_RAIL_TITLES.map((name, order) => ({
        id: 'slide-rail-' + (order + 1),
        order,
        name,
        program:
            order === 2
                ? { kind: 'slide', name: 'HeatMap', cue: 'night', parameters: {} }
                : solidBackground(colours[order % colours.length], order),
        layers: [
            {
                numericId: 1,
                type: 'shape',
                shape: 'rectangle',
                config: layerConfig(600 + order * 140, 540, 640, 420, 1),
                fill: '#f97316',
                strokeColor: '#fed7aa',
                strokeDash: [],
                strokeWidth: 8
            }
        ]
    }));
}
