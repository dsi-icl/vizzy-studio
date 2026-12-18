import { createFileRoute } from '@tanstack/react-router';

import { SourceWorkspace } from '~/components/SourceWorkspace';
import { StudioWorkspace } from '~/components/StudioWorkspace';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/source')({
    component: Source,
    head: () => ({ meta: [{ title: 'Source · Vizzy Studio' }] })
});

/** Source mode (S08): files in the left panel, the shared code editor and its preview. */
function Source() {
    const { projectId } = Route.useParams();
    const { branch } = Route.useSearch();
    return (
        <StudioWorkspace mode="source">
            <SourceWorkspace projectId={projectId} branch={branch ?? null} />
        </StudioWorkspace>
    );
}
