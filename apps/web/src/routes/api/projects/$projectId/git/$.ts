import { createFileRoute } from '@tanstack/react-router';

import { workspaceRequest } from '~/server/workspace/api';

export const Route = createFileRoute('/api/projects/$projectId/git/$')({
    server: {
        handlers: {
            GET: ({ request, context, params }) =>
                workspaceRequest(request, context, params.projectId, params._splat ?? '', 'git'),
            POST: ({ request, context, params }) =>
                workspaceRequest(request, context, params.projectId, params._splat ?? '', 'git')
        }
    }
});
