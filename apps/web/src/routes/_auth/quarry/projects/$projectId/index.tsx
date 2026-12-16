import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useRef } from 'react';
import { toast } from 'sonner';

import { ProjectForm } from '~/components/ProjectForm';
import { $updateProject } from '~/server/projects.fns';
import { projectQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/')({
    loader: async ({ context, params }) => {
        const project = await context.queryClient.ensureQueryData(
            projectQueryOptions(params.projectId)
        );
        return {
            projectName: project?.name ?? 'Project'
        };
    },
    head: ({ loaderData }) => ({
        meta: [{ title: `Project Info · ${loaderData?.projectName ?? 'Project'} · Vizzy Studio` }]
    }),
    component: InfoTab
});

function InfoTab() {
    const { projectId } = Route.useParams();
    const queryClient = useQueryClient();
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));

    const baseline = useRef(project);
    const mutation = useMutation({
        mutationFn: (data: Parameters<typeof $updateProject>[0]['data']) =>
            $updateProject({ data }),
        onSuccess: (_result, data) => {
            const { expected: _expected, id: _id, ...changes } = data;
            baseline.current = { ...baseline.current, ...changes };
            queryClient.invalidateQueries({ queryKey: ['projects'] });
        },
        onError: (e) => toast.error(e.message)
    });

    return (
        <div className="flex flex-col gap-6">
            <ProjectForm
                key={projectId}
                projectId={projectId}
                defaultValues={{
                    name: project.name,
                    authorOrganisation: project.authorOrganisation,
                    description: project.description,
                    tags: project.tags,
                    visibility: project.visibility,
                    heroImages: project.heroImages,
                    customControlUrl: project.customControlUrl ?? '',
                    customRenderUrl: project.customRenderUrl ?? '',
                    customRenderCompat: project.customRenderCompat ?? false,
                    customRenderProxy: project.customRenderProxy ?? false,
                    collaborators: project.collaborators
                }}
                onSubmit={({ collaborators: _collaborators, ...data }) => {
                    const patch = Object.fromEntries(
                        Object.entries(data)
                            .map(([k, v]) => [k, v ?? ''] as const)
                            .filter(
                                ([k, v]) =>
                                    JSON.stringify(v) !==
                                    JSON.stringify(
                                        Reflect.get(baseline.current, k) ??
                                            (typeof v === 'boolean' ? false : '')
                                    )
                            )
                    );
                    if (!Object.keys(patch).length) return;
                    const expected = Object.fromEntries(
                        Object.keys(patch).map((k) => [k, Reflect.get(baseline.current, k) ?? null])
                    );
                    mutation.mutate({ ...patch, id: projectId, expected });
                }}
                isSubmitting={mutation.isPending}
                submitLabel="Save changes"
                autoSave
                autoSaveDelayMs={1200}
            />
        </div>
    );
}
