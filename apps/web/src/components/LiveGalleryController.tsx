import { BroadcastIcon, CaretDownIcon, CaretUpIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useEffect, useState } from 'react';

import { createSignedServerFnFetch } from '~/lib/signedFetch';
import { $issueControllerPortalToken } from '~/server/portal.fns';

import { WorkspaceFrame } from './WorkspaceFrame';

export function LiveGalleryController({
    wall,
    project,
    commit,
    slide
}: {
    wall: string;
    project: string;
    commit: string;
    slide: string;
}) {
    const [token, setToken] = useState<string>();
    const [collapsed, collapse] = useState(false);
    useEffect(() => {
        let active = true;
        let timer: ReturnType<typeof setTimeout>;
        async function renew() {
            try {
                const grant = await $issueControllerPortalToken({
                    data: { wallId: wall, expected: { project, commit } },
                    fetch: createSignedServerFnFetch({ deviceKind: 'gallery', wallId: wall })
                });
                if (!active) return;
                if ('refused' in grant) return setToken(undefined);
                setToken(grant.token);
                timer = setTimeout(renew, Math.max(30000, grant.expiresAt - Date.now() - 60000));
            } catch {
                if (active) setToken(undefined);
            }
        }
        void renew();
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [wall, project, commit]);
    if (!token) return null;
    // Studio holds the wall (GAL-P53): the project's app controls stay usable here while Studio
    // drives the slides. Hide folds the panel to its bar.
    return (
        <section
            aria-label="Live project controller"
            className="fixed inset-x-4 bottom-4 z-40 hidden flex-col overflow-hidden rounded-2xl border border-line bg-raised text-text shadow-sheet has-[iframe]:flex"
        >
            <header className="flex h-16 shrink-0 items-center gap-3 pr-2 pl-5">
                <BroadcastIcon className="size-5 text-text-2" aria-hidden />
                <p className="min-w-0 flex-1 truncate text-body">
                    <span className="font-semibold">Studio is editing live</span>
                    <span className="text-text-2"> · Studio controls the slides</span>
                </p>
                <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-signal-frame bg-signal-bg px-2 text-xs font-semibold tracking-wide text-signal">
                    <span aria-hidden className="size-1.5 rounded-full bg-signal-fill" />
                    STUDIO
                </span>
                <Button
                    variant="ghost"
                    size="touch"
                    aria-expanded={!collapsed}
                    onClick={() => collapse(!collapsed)}
                >
                    {collapsed ? <CaretUpIcon /> : <CaretDownIcon />}
                    {collapsed ? 'Show' : 'Hide'}
                </Button>
            </header>
            <div className={collapsed ? 'hidden' : 'h-[60vh] border-t border-line'}>
                <WorkspaceFrame
                    controller
                    wall={wall}
                    project={project}
                    commit={commit}
                    portalToken={token}
                    entry="controller/Project"
                    actions={{ active: slide, sequence: 0, slides: [] }}
                />
            </div>
        </section>
    );
}
