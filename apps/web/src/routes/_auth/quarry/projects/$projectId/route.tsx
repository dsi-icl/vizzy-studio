import { createFileRoute, Outlet, useMatches, useNavigate } from '@tanstack/react-router';

import { ProjectUnavailable } from '~/components/ProjectUnavailable';
import { StudioShell, type StudioPage } from '~/components/StudioShell';
import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { sourceSearch } from '~/lib/sourceRequest';
import { z } from '~/lib/zod';
import { projectQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId')({
    validateSearch: z.object({
        branch: z
            .string()
            .regex(/^[a-f0-9]{32}$/)
            .optional()
            .catch(undefined),
        ...sourceSearch
    }),
    loader: async ({ context, params }) => {
        const project = await context.queryClient.ensureQueryData(
            projectQueryOptions(params.projectId)
        );
        return {
            projectName: project?.name ?? 'Project'
        };
    },
    notFoundComponent: ProjectUnavailable,
    component: ProjectLayout,
    head: ({ loaderData }) => ({
        meta: [{ title: `${loaderData?.projectName ?? 'Project'} · Studio · Vizzy Studio` }]
    })
});

const PAGES: Record<string, StudioPage> = {
    source: 'edit',
    media: 'media',
    versions: 'versions',
    run: 'run',
    settings: 'settings',
    controller: 'settings',
    audits: 'overview'
};

/** Every project page sits in the Studio shell: the context bar and the project menu. */
function ProjectLayout() {
    const { projectId } = Route.useParams();
    const { branch } = Route.useSearch();
    const navigate = useNavigate();
    // From the rendered match, not the location: a pending navigation must not move the menu.
    const page = useMatches({
        select: (matches) =>
            (matches.at(-1)?.routeId ?? '').split('/$projectId/')[1]?.replace(/\/$/, '') ?? ''
    });
    const source = page === 'source';
    // The slide kept live from Slides or Split (finding 33): its modes return to it as it is.
    const kept = useEditorStore((s) =>
        s.projectId === projectId && s.commitId && s.activeSlideId
            ? s.commitId + '/' + s.activeSlideId
            : null
    );
    const [commit, slide] = kept?.split('/') ?? [];
    const editing =
        source && commit && slide && EditorEngine.getInstance().holds(projectId, commit)
            ? { commit, slide }
            : undefined;
    return (
        <StudioShell
            projectId={projectId}
            current={PAGES[page] ?? 'overview'}
            mode={source ? 'source' : undefined}
            editing={editing}
            branch={branch ?? ''}
            onBranch={(key) =>
                source
                    ? // Source keeps one editing session per branch: open the branch afresh.
                      window.location.assign(
                          '/quarry/projects/' +
                              projectId +
                              '/source' +
                              (key ? '?branch=' + key : '')
                      )
                    : void navigate({
                          to: '.',
                          search: (old: { branch?: string }) => ({
                              ...old,
                              branch: key || undefined
                          })
                      })
            }
        >
            <div
                data-scroll-restoration-id="project-content"
                className={source ? 'h-full min-h-0' : 'h-full overflow-y-auto'}
            >
                <Outlet />
            </div>
        </StudioShell>
    );
}
