import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { scaffold } from '../../apps/web/src/lib/workspace';
import { commitFiles } from '../../apps/web/src/server/workspace/git';
import type { Release } from '../../apps/web/src/server/workspace/runs';
import type { Repository } from '../../apps/web/src/server/workspace/store';
import { discover } from '../../packages/sdk/discovery';

const chart = `import { defineElement, serverNow } from '@dsi-icl/vizzy-sdk';

export default defineElement(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    canvas.style.cssText = 'width:100vw;height:100vh;display:block';
    const ctx = canvas.getContext('2d')!;
    function draw() {
        const phase = serverNow() * Math.PI / 2000;
        ctx.fillStyle = '#081426';
        ctx.fillRect(0, 0, 1920, 1080);
        for (let i = -2; i <= 2; i++) {
            ctx.beginPath();
            ctx.strokeStyle = i === 0 ? '#ffbd59' : '#46d8ca';
            ctx.lineWidth = i === 0 ? 12 : 5;
            for (let x = 0; x <= 1920; x += 2) {
                ctx.lineTo(x, 540 + i * 56 + 320 * Math.sin(x / 150 + phase));
            }
            ctx.stroke();
        }
        requestAnimationFrame(draw);
    }
    draw();
    return canvas;
});
`;
const backdrop = `import { defineElement, onSlideChange, serverNow } from '@dsi-icl/vizzy-sdk';

export default defineElement(({ col = 0, row = 0, layout }) => {
    const field = document.createElement('div');
    const width = layout?.screenWidth ?? 1920;
    const height = layout?.screenHeight ?? 1080;
    field.style.cssText = 'position:fixed;left:0;top:0;transform-origin:0 0';
    field.style.width = width + 'px';
    field.style.height = height + 'px';
    function resize() {
        field.style.transform = 'scale(' + innerWidth / width + ',' + innerHeight / height + ')';
    }
    resize();
    addEventListener('resize', resize);
    let color = '#339ca8';
    onSlideChange(({ current }) => {
        color = current.cue === 'amber' ? '#da873f' : '#339ca8';
    });
    function draw() {
        const offset = (serverNow() % 4000) / 4000 * 240;
        const origin = col * width + row * height + offset;
        field.style.background = 'repeating-linear-gradient(135deg, #09182b ' +
            (-origin / Math.SQRT2) + 'px, ' + color + ' ' +
            ((20 - origin) / Math.SQRT2) + 'px, #09182b ' +
            ((240 - origin) / Math.SQRT2) + 'px)';
        requestAnimationFrame(draw);
    }
    draw();
    return field;
});
`;

// Only these built-in fixtures go through the local SDK compiler.
// Never compile a checkout, imported project or edited workspace here.
export async function seamRelease(repo: Repository, commitId: string): Promise<Release> {
    const service = scaffold('service', 'Counter');
    const sources = [
        [service.path, service.text],
        ['elements/Trace.tsx', chart],
        ['slides/Bands/screen.tsx', backdrop]
    ] as const;
    const entries = discover(sources.map(([path]) => path));
    const sdk = readFileSync('packages/sdk/index.js', 'utf8');
    const result = JSON.parse(
        execFileSync(
            process.execPath,
            [
                '--no-env-file',
                '-e',
                "import './packages/sdk/compiler.js'; console.log(JSON.stringify(await globalThis.invoke(JSON.parse(await Bun.stdin.text()))))"
            ],
            { input: JSON.stringify({ sources, entries, sdk }), encoding: 'utf8' }
        )
    ) as { error?: string; output?: { code: string; dependencies: string[] }[] };
    const output = result.output;
    if (!output || output.length !== entries.length)
        throw Error(result.error ?? 'Cannot build Screen Sync Lab');
    const files = await Promise.all(sources.map(([path, text]) => repo.entry(path, text)));
    let head = await repo.head();
    if (!head.version)
        head = await commitFiles(
            repo,
            { ...head, files, dirty: true },
            'feat(example): Add screen sync lab'
        );
    if (
        head.dirty ||
        !head.commit ||
        head.files.length !== files.length ||
        files.some(
            (f) =>
                !head.files.some((existing) => existing.path === f.path && existing.hash === f.hash)
        )
    )
        throw Error('Screen Sync Lab workspace already contains other code. Left untouched.');
    const programs = entries.map((entry, i) => ({ ...entry, ...output[i] }));
    const artifact = await repo.put(
        Buffer.from(
            JSON.stringify({
                sdk: 1,
                programs,
                assets: {},
                schedules: {},
                configVersion: 0,
                commit: head.commit
            })
        )
    );
    return {
        _id: commitId,
        project: repo.id,
        stage: 'main',
        source: head.commit,
        pack: head.pack,
        artifact,
        configVersion: 0,
        approvedBy: 'dev:seed',
        created: new Date(),
        tasks: [],
        backend: false
    };
}
