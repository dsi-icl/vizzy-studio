import { useState } from 'react';
import { toast } from 'sonner';

import { useEditorStore } from '~/lib/editorStore';
import { workspace, type Tree } from '~/lib/workspaceClient';

export function WorkspaceInsert({ project }: { project: string }) {
    const [items, setItems] = useState<Tree['entries']>([]);
    const branch = useEditorStore((s) => s.workspaceBranch);
    const add = useEditorStore((s) => s.addWebLayer);
    return (
        <select
            className="max-w-32 rounded border bg-background p-1 text-xs"
            aria-label="Insert programmable element"
            value=""
            onFocus={() => {
                void workspace<Tree>(branch ? project + ':' + branch : project, 'tree')
                    .then((tree) => setItems(tree.entries.filter((e) => e.kind === 'element')))
                    .catch(() => toast.error('Cannot load project code'));
            }}
            onChange={(e) => {
                const value = e.target.value;
                if (value === 'code') {
                    window.open(
                        '/quarry/projects/' +
                            project +
                            '/code' +
                            (branch ? '?branch=' + branch : ''),
                        '_blank',
                        'noopener'
                    );
                    return;
                }
                if (value) add(value);
            }}
        >
            <option value="" disabled>
                Insert element
            </option>
            {items.map((e) => (
                <option key={e.path} value={'vizzy:' + e.kind + '/' + e.name}>
                    {e.name} · {e.kind}
                </option>
            ))}
            <option value="code">Open Code tab…</option>
        </select>
    );
}
