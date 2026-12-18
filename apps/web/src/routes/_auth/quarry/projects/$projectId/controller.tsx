import { ArrowLeftIcon, LockIcon, MonitorIcon } from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { Skeleton } from '@repo/ui/components/skeleton';
import { Textarea } from '@repo/ui/components/textarea';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { isAdmin } from '~/lib/authz';
import {
    $getCustomControllerHtml,
    $upsertCustomControllerHtml
} from '~/server/customController.fns';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/controller')({
    component: ControllerPage
});

const PAGE = 'mx-auto w-full max-w-[1200px] px-gutter py-8 max-lg:px-6 max-md:px-4';

const EXAMPLE = `<!doctype html>
<html lang="en">
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font: 16px system-ui, sans-serif; margin: 24px; }
    button { display: block; width: 100%; margin: 0 0 12px; padding: 16px; font: inherit; }
  </style>
</head>
<body>
  <h1>Choose a view</h1>
  <button type="button">Overview</button>
  <button type="button">Detail</button>
</body>
</html>
`;

/** The preview shows markup only: scripts are removed and the frame is fully sandboxed. */
function withoutScripts(html: string) {
    return html.replace(/<script\b[\s\S]*?(<\/script\s*>|$)/gi, '');
}

function BackLink({ projectId }: { projectId: string }) {
    return (
        <Link
            to="/quarry/projects/$projectId"
            params={{ projectId }}
            className="mb-4 inline-flex items-center gap-1.5 text-text-2 hover:text-text"
        >
            <ArrowLeftIcon className="size-4" aria-hidden />
            Overview
        </Link>
    );
}

/** S19 Controller page: the HTML that replaces the Gallery controller, for administrators. */
function ControllerPage() {
    const { projectId } = Route.useParams();
    const { data: user } = useSuspenseQuery(authQueryOptions());
    if (!isAdmin(user?.role))
        return (
            <div className={PAGE}>
                <BackLink projectId={projectId} />
                <EmptyState
                    icon={LockIcon}
                    title="For administrators"
                    body="The controller page of a project is set by the site’s administrators."
                />
            </div>
        );
    return <ControllerEditor projectId={projectId} />;
}

function ControllerEditor({ projectId }: { projectId: string }) {
    const queryClient = useQueryClient();
    const saved = useQuery({
        queryKey: ['controllerHtml', projectId],
        queryFn: () => $getCustomControllerHtml({ data: { projectId } })
    });
    const [draft, setDraft] = useState<string>();
    const [started, setStarted] = useState(false);
    const html = draft ?? saved.data ?? '';
    const changed = draft !== undefined && draft !== (saved.data ?? '');
    const save = useMutation({
        mutationFn: (value: string) =>
            $upsertCustomControllerHtml({ data: { projectId, html: value } }),
        onSuccess: (_, value) => {
            queryClient.setQueryData(['controllerHtml', projectId], value);
            setDraft(undefined);
            setStarted(true);
            toast.success('Controller page saved', {
                description: 'Controllers use it from their next opening.'
            });
        }
    });

    if (saved.isError)
        return (
            <div className={PAGE}>
                <BackLink projectId={projectId} />
                <ErrorNotice
                    title="Couldn't read the controller page"
                    body={saved.error.message}
                    onRetry={() => void saved.refetch()}
                />
            </div>
        );
    const empty = saved.isSuccess && !saved.data && draft === undefined && !started;
    return (
        <div className={PAGE}>
            <BackLink projectId={projectId} />
            <PageHead
                title="Controller page"
                description={
                    changed
                        ? 'Unsaved changes'
                        : !saved.data
                          ? 'Not set. The project uses the Gallery controller.'
                          : 'Controllers show this page in place of the Gallery controller.'
                }
                actions={
                    saved.isSuccess &&
                    !empty && (
                        <Button
                            disabled={!changed || save.isPending}
                            onClick={() => save.mutate(html)}
                        >
                            {save.isPending ? 'Saving…' : 'Save'}
                        </Button>
                    )
                }
            />
            {save.isError && (
                <ErrorNotice
                    className="mt-6"
                    title="Couldn't save"
                    body={save.error.message + ' Your text is still here.'}
                    onRetry={() => save.mutate(html)}
                    retryLabel="Try again"
                    retrying={save.isPending}
                />
            )}
            {saved.isPending ? (
                <Skeleton className="mt-8 block h-[60vh]" />
            ) : empty ? (
                <EmptyState
                    className="mt-8"
                    icon={MonitorIcon}
                    title="No controller page"
                    body="Write HTML here to replace the Gallery controller for this project. The side bar stays."
                    action={
                        <div className="flex flex-wrap justify-center gap-3">
                            <Button onClick={() => setDraft(EXAMPLE)}>Start from an example</Button>
                            <Button variant="outline" onClick={() => setStarted(true)}>
                                Start empty
                            </Button>
                        </div>
                    }
                />
            ) : (
                <div className="mt-8 grid grid-cols-2 gap-6 max-lg:grid-cols-1">
                    <section className="flex min-w-0 flex-col">
                        <SectionHead title={<label htmlFor="controller-html">HTML</label>} />
                        <Textarea
                            id="controller-html"
                            spellCheck={false}
                            value={html}
                            onChange={(e) => setDraft(e.target.value)}
                            className="[field-sizing:fixed] h-[60vh] min-h-80 resize-y font-mono text-sm max-lg:h-[45vh]"
                        />
                    </section>
                    <section className="flex min-w-0 flex-col">
                        <SectionHead title="Preview, without scripts" />
                        {/* A page without its own background renders on the browser's white canvas. */}
                        <iframe
                            title="Controller page preview"
                            sandbox=""
                            srcDoc={withoutScripts(html)}
                            className="h-[60vh] min-h-80 w-full rounded-box border border-line bg-white max-lg:h-[45vh]"
                        />
                    </section>
                </div>
            )}
        </div>
    );
}
