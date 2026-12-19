import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';

import { SourceWorkspace } from '~/components/SourceWorkspace';
import { StudioWorkspace } from '~/components/StudioWorkspace';
import { releaseEditorScope } from '~/lib/editorScope';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/source')({
    component: Source,
    head: () => ({ meta: [{ title: 'Source · Vizzy Studio' }] })
});

/** Source mode (S08): files in the left panel, the shared code editor and its preview. */
function Source() {
    const { projectId } = Route.useParams();
    const { branch } = Route.useSearch();
    // The slide kept live for a return to Slides or Split is left on any other way out.
    const router = useRouter();
    useEffect(
        () => () => releaseEditorScope(projectId, router.state.location.pathname),
        [projectId, router]
    );
    return (
        <StudioWorkspace mode="source">
            <SourceWorkspace projectId={projectId} branch={branch ?? null} />
        </StudioWorkspace>
    );
}
