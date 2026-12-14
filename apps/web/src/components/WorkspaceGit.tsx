import { CopyIcon, GitBranchIcon, GitCommitIcon, KeyIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useState } from 'react';
import { toast } from 'sonner';

import { workspace, workspaceUrl, type SourceBranch, type Tree } from '~/lib/workspaceClient';

export function WorkspaceGit({
    refs,
    projectId,
    tree,
    blocked,
    initialize,
    action
}: {
    refs: SourceBranch[];
    projectId: string;
    tree: Tree;
    blocked: boolean;
    initialize: () => void;
    action: (f: () => Promise<void>) => Promise<void>;
}) {
    const [token, setToken] = useState('');
    const [command, setCommand] = useState(true);
    const branch = tree.refName ?? 'main';
    const url = window.location.origin + workspaceUrl(projectId) + 'git';
    const clone =
        'git clone ' +
        (branch === 'main' ? '' : '--branch ' + branch + ' ') +
        url +
        ' vizzy-' +
        projectId;
    const value = command ? clone : url;
    const empty =
        refs.length === 1 &&
        !refs[0]?.key &&
        tree.version === 0 &&
        !tree.files.length &&
        !tree.commit &&
        !tree.dirty &&
        branch === 'main';
    async function copy() {
        try {
            await navigator.clipboard.writeText(value);
            toast.success(command ? 'Clone command copied' : 'Repository URL copied');
        } catch {
            toast.error('Select the text and copy it manually.');
        }
    }
    return (
        <section
            aria-label="Git repository"
            className="overflow-hidden rounded-xl border bg-card shadow-sm"
        >
            <div className="flex flex-wrap items-center gap-3 border-b bg-muted/40 px-5 py-3">
                <GitBranchIcon size={19} />
                <h3 className="font-semibold">Git repository</h3>
                <code className="rounded border bg-background px-2 py-1 text-xs break-all">
                    {branch}
                </code>
                <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                    <GitCommitIcon size={16} />
                    {tree.commit ? tree.commit.slice(0, 10) : 'No commits'}
                    {tree.dirty ? ' · Uncommitted edits' : ''}
                </span>
            </div>
            <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
                <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                        <h4 className="font-semibold">Clone with Git</h4>
                        <div className="ml-auto flex rounded-lg border p-0.5">
                            {['Command', 'URL'].map((label, i) => (
                                <button
                                    type="button"
                                    key={label}
                                    className="rounded-md px-3 py-1 text-xs text-muted-foreground aria-pressed:bg-muted aria-pressed:font-semibold aria-pressed:text-foreground"
                                    aria-pressed={command === (i === 0)}
                                    onClick={() => setCommand(i === 0)}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="flex items-center gap-3 rounded-lg bg-slate-950 p-3 text-slate-100">
                        <code
                            aria-label="Clone instructions"
                            className="min-w-0 flex-1 cursor-text font-mono text-xs leading-5 break-all select-all"
                        >
                            {command ? (
                                value
                            ) : (
                                <>
                                    <span data-git-variable>{window.location.origin}</span>
                                    /api/projects/<span data-git-variable>{projectId}</span>
                                    /workspace/git
                                </>
                            )}
                        </code>
                        <button
                            type="button"
                            className="rounded p-2 hover:bg-white/15"
                            aria-label={command ? 'Copy clone command' : 'Copy repository URL'}
                            onClick={copy}
                        >
                            <CopyIcon size={18} />
                        </button>
                    </div>
                    <p className="text-muted-foreground">
                        {!tree.commit && tree.dirty
                            ? 'Commit the Studio draft before cloning. Uncommitted files stay in Studio.'
                            : !tree.commit && refs.some((r) => r.key)
                              ? 'Select a committed source branch above to clone it. Main has no commits.'
                              : tree.commit
                                ? 'Clones include committed files only. Commit Studio drafts before pushing from your editor.'
                                : 'Push an existing repository before cloning to keep its original history.'}{' '}
                        Publishing stays in Stages.
                    </p>
                </div>
                <div className="min-w-0 space-y-3 border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
                    <h4 className="flex items-center gap-2 font-semibold">
                        <KeyIcon size={17} />
                        Git access
                    </h4>
                    <p className="text-muted-foreground">
                        Use your email and a one-hour project password when Git prompts you.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={blocked}
                            onClick={() =>
                                action(async () =>
                                    setToken(
                                        (
                                            await workspace<{ token: string }>(
                                                projectId,
                                                'token',
                                                'POST'
                                            )
                                        ).token
                                    )
                                )
                            }
                        >
                            Generate password
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={blocked}
                            onClick={() =>
                                action(async () => {
                                    await workspace(projectId, 'token', 'DELETE');
                                    setToken('');
                                    toast.success('Git access revoked');
                                })
                            }
                        >
                            Revoke my passwords
                        </Button>
                    </div>
                    {token && (
                        <input
                            type="password"
                            className="w-full rounded border p-2"
                            aria-label="Git password"
                            readOnly
                            value={token}
                            onFocus={(e) => e.target.select()}
                        />
                    )}
                </div>
            </div>
            {empty && (
                <div className="flex flex-wrap items-center gap-4 border-t bg-muted/20 px-5 py-4">
                    <div className="min-w-48 flex-1">
                        <h4 className="font-semibold">Start with Vite</h4>
                        <p className="mt-1 text-muted-foreground">
                            The first clone, fetch or remote listing of an empty repository creates
                            a Vite project with the SDK and a Welcome element using your project
                            title and organisation. You can also create it here.
                        </p>
                    </div>
                    <Button disabled={blocked} onClick={initialize}>
                        Create starter in Studio
                    </Button>
                </div>
            )}
        </section>
    );
}
