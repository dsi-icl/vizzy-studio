export const guestImage = 'oven/bun:1.4.5';
export const uri = 'mongodb://127.0.0.1:37018/vizzy_dev?replicaSet=rs0&directConnection=true';
export const layouts = [
    ['desktop', 'Desktop', 1, 1],
    ['dual', 'Dual display', 2, 1],
    ['lab', 'Laboratory', 2, 2],
    ['observatory', 'Data Observatory', 16, 4],
    ['signage', 'Portrait signage', 1, 1]
] as const;
export const walls = layouts.map(([id, name, columns, rows]) => ({
    wallId: 'dev-' + id,
    name,
    layoutTemplate: {
        columns,
        rows,
        screenWidth: id === 'signage' ? 1080 : 1920,
        screenHeight: id === 'signage' ? 1920 : 1080
    }
}));
export const examples = [
    ['welcome', 'Welcome to Vizzy', 'desktop'],
    ['media', 'Media Showcase', 'desktop'],
    ['atlas', 'Interactive Atlas', 'desktop'],
    ['seams', 'Screen Sync Lab', 'lab'],
    ['grid', 'Wall Calibration', 'lab'],
    ['coordinates', 'Wall Coordinates', 'lab'],
    ['dashboard', 'Programmable Dashboard', 'dual'],
    ['tasks', 'Background Tasks', 'desktop'],
    ['empty', 'Empty Project', 'desktop'],
    ['dual', 'Dual panorama', 'dual'],
    ['signage', 'Portrait poster', 'signage'],
    ['observatory', 'Observatory grid', 'observatory']
] as const;
export const emails = ['admin', 'editor', 'collaborator', 'viewer'].map((n) => n + '@example.test');
export const ports = {
    bitcoin: ['do-bitcoin-vizzy', 'feat/programmatic-vizzy'],
    starter: ['do-starter-vizzy', 'feat/vizzy-port'],
    microlod: ['do-micrlod-playground', 'main']
} as const;
