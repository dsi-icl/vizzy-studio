import * as Y from 'yjs';

import {
    editorLimit,
    checkPath,
    conflict,
    WorkspaceError,
    type Repository,
    type Head
} from './store';

export async function editFile(
    repo: Repository,
    base: Head,
    path: string,
    text: string | null,
    draft?: string,
    resolvedBy?: string
) {
    checkPath(path);
    const entries = base.files.filter((f) => f.path !== path);
    if (text === null && entries.length === base.files.length)
        throw new WorkspaceError('No such file', 404);
    if (path.toLowerCase() === 'vizzy.json' && text !== null)
        throw new WorkspaceError('Configure scheduled tasks in the Code tab');
    if (text !== null)
        entries.push({
            ...(await repo.entry(path, text)),
            draft,
            resolvedBy: draft ? base.files.find((f) => f.path === path)?.resolvedBy : resolvedBy,
            seed: draft
                ? (base.files.find((f) => f.path === path)?.seed ??
                  base.files.find((f) => f.path === path)?.hash)
                : crypto.randomUUID()
        });
    return repo.save(base, { files: entries, dirty: true });
}

export async function document(repo: Repository, head: Head, path: string) {
    const file = head.files.find((f) => f.path === path);
    if (!file) throw new WorkspaceError('File removed', 404);
    if (file.size > editorLimit)
        throw new WorkspaceError(
            'Large assets and vendor modules are read-only in Studio. Update through Git.',
            413
        );
    const doc = new Y.Doc();
    if (file.draft) Y.applyUpdate(doc, Buffer.from(file.draft, 'base64'));
    else {
        // Editors opening the same immutable blob must see the same initial item IDs.
        doc.clientID = parseInt(file.hash.slice(0, 8), 16) || 1;
        doc.getText('source').insert(0, (await repo.read(file.hash)).toString());
    }
    return doc;
}
export async function merge(repo: Repository, base: Head, path: string, update: string) {
    const doc = await document(repo, base, path);
    try {
        Y.applyUpdate(doc, Buffer.from(update, 'base64'));
        if (doc.store.pendingStructs || doc.store.pendingDs) throw conflict();
        const draft = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
        if (draft.length > 900000)
            throw new WorkspaceError('Commit and reopen this large draft', 413);
        return await editFile(repo, base, path, doc.getText('source').toString(), draft);
    } finally {
        doc.destroy();
    }
}
