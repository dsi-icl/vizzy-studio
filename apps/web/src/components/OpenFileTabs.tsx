import { XIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';

import type { OpenFiles } from '~/lib/openFiles';

/**
 * The code editor's open files as tabs (prototype S08/S09 "Open files"): the file shown is
 * selected, a dot marks edits not yet saved as a version, and each tab closes on its own.
 */
export function OpenFileTabs({
    files,
    blocked,
    show,
    close
}: {
    files: OpenFiles;
    /** The shown file is still saving: other tabs wait. */
    blocked: boolean;
    show: (path: string) => void;
    close: (path: string) => void;
}) {
    return (
        <div
            role="tablist"
            aria-label="Open files"
            className="flex min-w-0 flex-1 items-stretch gap-1 overflow-x-auto"
        >
            {files.tabs.map((path) => {
                const active = path === files.active;
                const name = path.split('/').pop() ?? path;
                const dirty = files.dirty.includes(path);
                return (
                    <div
                        key={path}
                        className={cn(
                            'group flex h-8 shrink-0 items-center rounded-ctl font-mono text-ui',
                            active ? 'bg-press text-text' : 'text-text-2 hover:bg-hover'
                        )}
                    >
                        <button
                            type="button"
                            role="tab"
                            aria-selected={active}
                            title={path}
                            disabled={blocked && !active}
                            className="flex h-full items-center gap-1.5 pr-1 pl-2.5 outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-55"
                            onClick={() => show(path)}
                        >
                            {active ? path : name}
                            {dirty && (
                                <span
                                    className="size-1.5 rounded-full bg-accent"
                                    aria-label="Unsaved edits"
                                    role="img"
                                />
                            )}
                        </button>
                        <button
                            type="button"
                            aria-label={'Close ' + name}
                            title={'Close ' + name}
                            disabled={blocked && active}
                            className="mr-1 grid size-6 place-items-center rounded-ctl text-text-2 hover:bg-hover hover:text-text focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-55"
                            onClick={() => close(path)}
                        >
                            <XIcon className="size-3.5" />
                        </button>
                    </div>
                );
            })}
        </div>
    );
}
