import { CopyIcon, GitBranchIcon, GitCommitIcon, KeyIcon } from '@phosphor-icons/react';
import { useAuth } from '@repo/auth/tanstack/hooks';
import { Button } from '@repo/ui/components/button';
import { useState } from 'react';
import { toast } from 'sonner';

import { workspace, type SourceBranch, type Tree } from '~/lib/workspaceClient';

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
    const { user } = useAuth();
    const username = user?.email ?? '';
    const [command, setCommand] = useState(true);
    const branch = tree.refName ?? 'main';
    const url = window.location.origin + '/api/projects/' + projectId + '/git';
    const folder = 'vizzy-' + projectId;
    const clone =
        'git clone ' + (branch === 'main' ? '' : '--branch ' + branch + ' ') + url + ' ' + folder;
    const value = command ? clone : url;
    const empty =
        refs.length === 1 &&
        !refs[0]?.key &&
        tree.version === 0 &&
        !tree.files.length &&
        !tree.commit &&
        !tree.dirty &&
        branch === 'main';
    const starter =
        empty ||
        ['package.json', 'vite.config.ts', 'elements/Welcome.tsx'].every((path) =>
            tree.files.some((file) => file.path === path)
        );
    const commands = (command ? 'cd ' + folder + '\n' : '') + 'bun install\nbun run dev';
    async function copy(text: string, message: string) {
        try {
            await navigator.clipboard.writeText(text);
            toast.success(message);
        } catch {
            // Some embedded browsers refuse the Clipboard API; copy through a selected field.
            if (copyBySelection(text)) toast.success(message);
            else toast.error('Select the text and copy it manually.');
        }
    }
    if (tree.gitHidden)
        return (
            <p>
                Restore this branch in Git to clone it. Its commit and Studio history are preserved.
            </p>
        );
    return (
        <section
            aria-label="Git repository"
            className="overflow-hidden rounded-xl border bg-background shadow-sm"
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
                                    /git
                                </>
                            )}
                        </code>
                        <button
                            type="button"
                            className="rounded p-2 hover:bg-white/15"
                            aria-label={command ? 'Copy clone command' : 'Copy repository URL'}
                            onClick={() =>
                                copy(
                                    value,
                                    command ? 'Clone command copied' : 'Repository URL copied'
                                )
                            }
                        >
                            <CopyIcon size={18} />
                        </button>
                    </div>
                    <p className="text-muted-foreground">
                        {!tree.commit && tree.dirty
                            ? 'Commit the Studio draft before cloning. Uncommitted files stay in Studio.'
                            : !tree.commit && refs.some((r) => r.key)
                              ? 'Close this dialog and select a committed source branch to clone it. Main has no commits.'
                              : tree.commit
                                ? 'Clones include committed files only. Commit Studio drafts before pushing from your editor.'
                                : 'The first clone, fetch or remote listing adds the SDK and a Welcome element. To import existing code, push it first.'}{' '}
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
                    {username && (
                        <GitSecretRow
                            label="Username"
                            value={username}
                            onCopy={() => copy(username, 'Username copied')}
                        />
                    )}
                    {token && (
                        <div className="space-y-2 rounded-box border border-line-2 bg-raised p-3">
                            <p className="font-medium">Shown once. Copy it now.</p>
                            <GitSecretRow
                                label="Password"
                                value={token}
                                onCopy={() => copy(token, 'Password copied')}
                            />
                            <p className="text-text-2">
                                It works for one hour. Generate another when it expires.
                            </p>
                        </div>
                    )}
                </div>
            </div>
            {starter && (
                <div className="grid gap-4 border-t bg-muted/20 p-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
                    <div className="min-w-0 space-y-2">
                        <h4 className="font-semibold">Run locally</h4>
                        <p className="text-muted-foreground">
                            {command
                                ? 'After cloning, run these commands in the same terminal.'
                                : 'Open a terminal in the cloned folder and run these commands.'}{' '}
                            The preview requires Bun.
                        </p>
                        <div className="flex items-start gap-3 rounded-lg bg-slate-950 p-3 text-slate-100">
                            <pre className="min-w-0 flex-1 text-xs leading-5 break-all whitespace-pre-wrap">
                                <code aria-label="Local preview commands">{commands}</code>
                            </pre>
                            <button
                                type="button"
                                className="rounded p-2 hover:bg-white/15"
                                aria-label="Copy preview commands"
                                onClick={() => copy(commands, 'Preview commands copied')}
                            >
                                <CopyIcon size={18} />
                            </button>
                        </div>
                        <p className="text-muted-foreground">
                            Open the local URL printed in the terminal to preview your presentation.
                        </p>
                    </div>
                    {empty && (
                        <div className="space-y-3 border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
                            <h4 className="font-semibold">Work in the browser</h4>
                            <p className="text-muted-foreground">
                                Create the first commit on main with the SDK and a Welcome element.
                            </p>
                            <Button disabled={blocked} onClick={initialize}>
                                Edit in Studio
                            </Button>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}

/** One labelled value in readable, selectable text with a Copy button (Git username and password). */
function GitSecretRow({
    label,
    value,
    onCopy
}: {
    label: string;
    value: string;
    onCopy: () => void;
}) {
    return (
        <div className="space-y-1">
            <span className="text-text-2">{label}</span>
            <div className="flex items-center gap-2">
                <input
                    type="text"
                    readOnly
                    aria-label={'Git ' + label.toLowerCase()}
                    value={value}
                    spellCheck={false}
                    autoComplete="off"
                    onFocus={(e) => e.target.select()}
                    className="h-control min-w-0 flex-1 rounded-ctl border border-line-2 bg-field px-2 font-mono text-xs select-all"
                />
                <Button
                    size="sm"
                    variant="outline"
                    onClick={onCopy}
                    aria-label={'Copy Git ' + label.toLowerCase()}
                >
                    <CopyIcon /> Copy
                </Button>
            </div>
        </div>
    );
}

function copyBySelection(text: string) {
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    try {
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        field.remove();
    }
}
