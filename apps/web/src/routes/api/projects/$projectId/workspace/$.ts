import { createFileRoute } from '@tanstack/react-router';

import { workspaceRequest } from '~/server/workspace/api';

export const Route = createFileRoute('/api/projects/$projectId/workspace/$')({
    server: {
        handlers: {
            GET: ({ request, context, params }) =>
                workspaceRequest(request, context, params.projectId, params._splat ?? ''),
            POST: ({ request, context, params }) =>
                workspaceRequest(request, context, params.projectId, params._splat ?? ''),
            PUT: ({ request, context, params }) =>
                workspaceRequest(request, context, params.projectId, params._splat ?? ''),
            DELETE: ({ request, context, params }) =>
                workspaceRequest(request, context, params.projectId, params._splat ?? '')
        }
    }
});
