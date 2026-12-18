import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Outlet, useNavigate, useParams } from '@tanstack/react-router';

import { lastEditMode, StudioShell } from '~/components/StudioShell';
import { z } from '~/lib/zod';
import { commitQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/editor')({
    validateSearch: z.object({
        mode: z.enum(['slides', 'split']).optional().catch(undefined),
        format: z.string().max(128).optional().catch(undefined),
        branch: z
            .string()
            .regex(/^[a-f0-9]{32}$/)
            .optional()
            .catch(undefined)
    }),
    head: () => ({
        meta: [{ title: 'Editor · Studio · Vizzy Studio' }]
    }),
    component: EditorLayout
});

/** The slide editor sits in the Studio shell, with the project menu as icons (decision 58). */
function EditorLayout() {
    const { projectId, commitId } = useParams({ strict: false });
    const search = Route.useSearch();
    const navigate = useNavigate();
    const { data: commit } = useQuery({
        ...commitQueryOptions(commitId ?? ''),
        enabled: !!commitId
    });
    if (!projectId || !commitId) return <Outlet />;
    const mode = search.mode ?? (lastEditMode(projectId) === 'split' ? 'split' : 'slides');
    return (
        <StudioShell
            projectId={projectId}
            current="edit"
            mode={mode}
            format={commit?.stageId}
            branch={commit?.workspaceBranch ?? ''}
            onFormat={(format) =>
                void navigate({
                    to: '/quarry/editor/$projectId',
                    params: { projectId },
                    search: { format, mode }
                })
            }
            onBranch={(branch) =>
                void navigate({
                    to: '/quarry/editor/$projectId',
                    params: { projectId },
                    search: { branch: branch || undefined, format: commit?.stageId, mode }
                })
            }
        >
            <Outlet />
        </StudioShell>
    );
}
