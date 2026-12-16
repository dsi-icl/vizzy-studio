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
    return (
        <section
            aria-label="Live project controller"
            className="fixed inset-x-4 bottom-4 z-40 hidden flex-col rounded-lg border bg-background shadow-lg has-[iframe]:flex"
        >
            <button
                type="button"
                aria-expanded={!collapsed}
                className="p-3 text-sm"
                onClick={() => collapse(!collapsed)}
            >
                {collapsed ? 'Show' : 'Hide'} live controller · Studio controls slide navigation
            </button>
            <div className={collapsed ? 'hidden' : 'h-[60vh]'}>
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
