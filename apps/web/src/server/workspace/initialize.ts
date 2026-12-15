import { version } from '../../../../../packages/sdk/package.json';
import { commitFiles } from './git';
import { WorkspaceError, type Head, type InitialCommit, type Repository } from './store';

export function starterFiles(
    project: { name: string; authorOrganisation?: string | null },
    origin: string
) {
    const title = JSON.stringify(project.name);
    const org = JSON.stringify(project.authorOrganisation ?? '');
    return {
        '.gitignore': 'node_modules/\ndist/\n.vite/\n.env*\n',
        'package.json':
            JSON.stringify(
                {
                    name: 'vizzy-workspace',
                    private: true,
                    type: 'module',
                    scripts: { dev: 'vite' },
                    devDependencies: {
                        '@dsi-icl/vizzy-sdk': new URL('/sdk/vizzy-sdk-' + version + '.tgz', origin)
                            .href,
                        vite: '^8.0.0'
                    }
                },
                null,
                2
            ) + '\n',
        'vite.config.ts': `import { defineConfig } from 'vite';
import { vizzy } from '@dsi-icl/vizzy-sdk/vite';

export default defineConfig({
    plugins: [vizzy({ entry: 'elements/Welcome.tsx' })]
});
`,
        'elements/Welcome.tsx': `// @vizzy-id Welcome
import { defineElement, h } from '@dsi-icl/vizzy-sdk';

const title = ${title};
const organisation = ${org};

const layout = 'display:grid;place-content:center;gap:2vh;height:100vh';
const theme = 'background:#102840;color:white;text-align:center;font-family:system-ui';

export default defineElement(() => (
    <main style={layout + ';' + theme}>
        <strong style="font-size:6vw">{title}</strong>
        <span style="font-size:2.5vw;color:#8bdfd4">{organisation}</span>
    </main>
));
`,
        'README.md': `# Vizzy workspace

Install Bun 1.4.4 and Node.js 26, then run \`bun install\`. The SDK comes from the Vizzy installation
where the workspace was created. If you move to another server, update the SDK
URL in package.json before installing.

Run \`bun run dev\` and open the Vite URL for the preview.
Use /wall and /controller for separate views.
Edit elements/Welcome.tsx to change the example. Its title and organisation
were copied when the workspace was initialized.

Push to origin and review the source in Studio. Place Welcome on a slide
and publish through Stages when ready. A push alone does not update the wall.
Add project/screen.tsx only if you want a full application to take over playback.

## Where code goes

- elements/Name.tsx adds an element to place on a designed slide.
- slides/Name/screen.tsx and slides/Name/controller.tsx define a slide and its controls.
- project/controller.tsx supplies shared controls.
- server/index.ts handles wall commands and shared inputs.
- server/functions/Name.ts and tasks/Name.ts run on Vizzy. Configure schedules in Studio.
- assets/ is for small text files. Upload media in Studio and bind it under Code assets.

The local preview simulates the backend. Test publication, permissions, tasks and
recovery in Vizzy. The installed SDK README covers the API and preview options.
`
    };
}

export async function initializeWorkspace(
    repo: Repository,
    base: Head,
    project: Parameters<typeof starterFiles>[0],
    origin: string,
    record: InitialCommit
) {
    if (repo.branch || base.version || base.commit || base.files.length || base.dirty)
        throw new WorkspaceError('Initialize an empty main branch only', 409);
    const files = await Promise.all(
        Object.entries(starterFiles(project, origin)).map(([path, text]) => repo.entry(path, text))
    );
    // commitFiles publishes the complete tree with one version-checked head change.
    return commitFiles(repo, { ...base, files, dirty: true }, 'Initialize Vizzy workspace', record);
}
