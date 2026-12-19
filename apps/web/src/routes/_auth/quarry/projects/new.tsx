import { Button } from '@repo/ui/components/button';
import { PageHead } from '@repo/ui/components/page-head';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';

import { ProjectForm } from '~/components/ProjectForm';
import { editLink } from '~/lib/studioLinks';
import { $createProject } from '~/server/projects.fns';

export const Route = createFileRoute('/_auth/quarry/projects/new')({
    head: () => ({
        meta: [{ title: 'New project · Studio · Vizzy Studio' }]
    }),
    component: NewProject
});

/** S02: a new project. It opens in the editor; its overview holds everything else. */
function NewProject() {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const mutation = useMutation({
        mutationFn: (data: Parameters<typeof $createProject>[0]['data']) =>
            $createProject({ data }),
        onSuccess: (project) => {
            toast.success('Project created');
            void queryClient.invalidateQueries({ queryKey: ['projects'] });
            // A new project has nothing to resume: it opens in the editor on its first slide (S03).
            void navigate(editLink(project.id, 'slides'));
        },
        onError: (e) => toast.error(e.message)
    });

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-gutter py-10 max-md:px-4 max-md:py-6">
            <nav aria-label="Breadcrumb" className="text-text-2">
                <Link to="/quarry" className="hover:text-text">
                    Projects
                </Link>
                <span aria-hidden className="mx-2 text-text-3">
                    /
                </span>
                <span>New project</span>
            </nav>
            <PageHead title="New project" />
            <ProjectForm
                // The form requires a wall format before it submits (decision 104).
                onSubmit={({ layout, ...data }) => layout && mutation.mutate({ ...data, layout })}
                isSubmitting={mutation.isPending}
                actions={
                    <Button variant="ghost" nativeButton={false} render={<Link to="/quarry" />}>
                        Cancel
                    </Button>
                }
            />
        </div>
    );
}
