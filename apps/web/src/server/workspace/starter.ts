import { discover } from '~/lib/workspace';

import bitcoin from '../../../../../packages/sdk/example/elements/Bitcoin.tsx?raw';
import controller from '../../../../../packages/sdk/example/project/controller.tsx?raw';
import backend from '../../../../../packages/sdk/example/server/index.ts?raw';
import { WorkspaceError, type Repository, type Head } from './store';

export async function addBitcoin(repo: Repository, base: Head) {
    const entries = discover(base.files.map((f) => f.path));
    if (
        entries.some(
            (e) =>
                e.kind === 'backend' ||
                (e.kind === 'controller' && e.name === 'Project') ||
                (e.kind === 'element' && e.name === 'Bitcoin')
        )
    )
        throw new WorkspaceError(
            'This starter needs a free backend, project controller and Bitcoin element name. Existing code was kept.',
            409
        );
    const files = await Promise.all([
        repo.entry('server/index.ts', backend),
        repo.entry('project/controller.tsx', controller),
        repo.entry('elements/Bitcoin.tsx', bitcoin)
    ]);
    return repo.save(base, { dirty: true, files: [...base.files, ...files] });
}
