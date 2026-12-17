import { Button } from '@repo/ui/components/button';
import { useInfiniteQuery } from '@tanstack/react-query';

import { workspace } from '~/lib/workspaceClient';

type Event = { at: string; version: number; by: string; commit: string; path?: string };

export function WorkspaceActivity({ id, version }: { id: string; version: number }) {
    const activity = useInfiniteQuery({
        queryKey: ['workspace-activity', id, version],
        initialPageParam: 0,
        queryFn: ({ pageParam }) =>
            workspace<Event[]>(id, 'activity' + (pageParam ? '?before=' + pageParam : '')),
        getNextPageParam: (page) => (page.length === 30 ? page.at(-1)?.version : undefined),
        gcTime: 0
    });
    if (activity.isError)
        return (
            <Button size="xs" variant="outline" onClick={() => activity.refetch()}>
                Retry loading activity
            </Button>
        );
    if (!activity.data?.pages[0].length) return null;
    return (
        <section className="space-y-2">
            <h4 className="font-semibold">Git pushes and resolved edits</h4>
            <ol className="max-h-64 divide-y overflow-auto">
                {activity.data.pages.flat().map((event) => (
                    <li key={event.version} className="py-2 break-all">
                        {event.by}{' '}
                        {event.path ? (
                            <>
                                resolved edits in <code>{event.path}</code>
                            </>
                        ) : (
                            <>
                                pushed <code>{event.commit.slice(0, 8)}</code>
                            </>
                        )}
                        <time className="block text-xs text-muted-foreground" dateTime={event.at}>
                            {new Date(event.at).toLocaleString()}
                        </time>
                    </li>
                ))}
            </ol>
            {activity.hasNextPage && (
                <Button
                    variant="outline"
                    size="xs"
                    disabled={activity.isFetching}
                    onClick={() => activity.fetchNextPage()}
                >
                    Older activity
                </Button>
            )}
        </section>
    );
}
