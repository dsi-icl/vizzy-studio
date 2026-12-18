import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect } from 'react';

import { lastEditMode, rememberSlide, StudioShell } from '~/components/StudioShell';
import { useEditorStore } from '~/lib/editorStore';
import { sourceSearch } from '~/lib/sourceRequest';
import { editLink } from '~/lib/studioLinks';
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
            .catch(undefined),
        ...sourceSearch
    }),
    head: () => ({
        meta: [{ title: 'Editor · Studio · Vizzy Studio' }]
    }),
    component: EditorLayout
});

/** The slide editor sits in the Studio shell, with the project menu as icons (decision 58). */
function EditorLayout() {
    const { projectId, commitId, slideId } = useParams({ strict: false });
    const search = Route.useSearch();
    const navigate = useNavigate();
    const { data: commit } = useQuery({
        ...commitQueryOptions(commitId ?? ''),
        enabled: !!commitId
    });
    // The slide on screen: the store's once it has loaded this working copy, else the address's.
    const shown = useEditorStore((s) =>
        s.commitId === commitId && s.stageId ? s.activeSlideId : null
    );
    const slide = shown ?? slideId;
    const stageId = commit?.stageId;

    // Links back from Source, Media and the other project pages return to this format and slide.
    useEffect(() => {
        if (projectId && stageId && shown) rememberSlide(projectId, stageId, shown);
    }, [projectId, stageId, shown]);

    if (!projectId || !commitId || !slide) return <Outlet />;
    const mode = search.mode ?? (lastEditMode(projectId) === 'split' ? 'split' : 'slides');
    const branch = commit?.workspaceBranch ?? '';
    return (
        <StudioShell
            projectId={projectId}
            current="edit"
            mode={mode}
            format={stageId}
            branch={branch}
            editing={{ commit: commitId, slide }}
            onFormat={(format) => void navigate(editLink(projectId, mode, { branch, format }))}
            onBranch={(key) =>
                void navigate(editLink(projectId, mode, { branch: key, format: stageId }))
            }
        >
            <Outlet />
        </StudioShell>
    );
}
