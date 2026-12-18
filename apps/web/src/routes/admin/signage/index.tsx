import { PauseCircleIcon, PlusIcon, SlideshowIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { EmptyState } from '@repo/ui/components/feedback';
import { PageHead } from '@repo/ui/components/page-head';
import { Status } from '@repo/ui/components/status';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';

import { EmptyList } from '~/components/library/AdminFeedback';
import { glyphSize } from '~/components/operations/walls';
import { useAdminRows } from '~/components/ResourceTable';
import { NewLoopDialog } from '~/components/signage/NewLoopDialog';
import { signageSlideshowsQueryOptions } from '~/server/signage.queries';

export const Route = createFileRoute('/admin/signage/')({
    loader: ({ context }) => context.queryClient.ensureQueryData(signageSlideshowsQueryOptions()),
    component: SignageIndex,
    head: () => ({ meta: [{ title: 'Signage · Operations · Vizzy' }] })
});

function SignageIndex() {
    const { data: slideshows } = useSuspenseQuery(signageSlideshowsQueryOptions());
    const [creating, setCreating] = useState(false);
    const { rows, toolbar, reset } = useAdminRows(
        slideshows,
        'Search loops',
        (s) => s.name + ' ' + s.createdBy,
        [
            {
                title: 'statuses',
                all: 'Enabled or not',
                options: ['Enabled', 'Disabled'],
                key: (s) => (s.enabled ? 'Enabled' : 'Disabled')
            }
        ]
    );
    return (
        <>
            <PageHead
                title="Signage"
                description="Loops of published slides that play on walls when nothing else is shown."
                actions={
                    <Button onClick={() => setCreating(true)}>
                        <PlusIcon /> New loop
                    </Button>
                }
            />
            <NewLoopDialog open={creating} onOpenChange={setCreating} chooseOwner />
            {slideshows.length === 0 ? (
                <EmptyState
                    icon={SlideshowIcon}
                    title="No loops yet"
                    body="Create a loop, add published slides and choose the walls it plays on."
                    action={
                        <Button variant="outline" onClick={() => setCreating(true)}>
                            New loop
                        </Button>
                    }
                />
            ) : (
                <>
                    {toolbar}
                    {rows.length === 0 ? (
                        <EmptyList title="No loops match" reset={reset}>
                            Clear the search or change the filter.
                        </EmptyList>
                    ) : (
                        <ul className="flex flex-col divide-y divide-line rounded-box border border-line">
                            {rows.map((s) => (
                                <li key={s.id}>
                                    <Link
                                        to="/admin/signage/$slideshowId"
                                        params={{ slideshowId: s.id }}
                                        className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 outline-accent hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2"
                                    >
                                        <span className="grid w-20 shrink-0 place-items-center">
                                            <WallGlyph
                                                wall={s.layout}
                                                size={glyphSize(s.layout, 80, 28)}
                                            />
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate font-medium">
                                                {s.name}
                                            </span>
                                            <span className="block font-mono text-ui text-text-2">
                                                {s.layout.columns} × {s.layout.rows} screens,{' '}
                                                {s.layout.screenWidth} × {s.layout.screenHeight}
                                            </span>
                                        </span>
                                        <span className="w-48 truncate text-ui text-text-2">
                                            {s.createdBy}
                                        </span>
                                        <span className="text-ui text-text-2">
                                            {s.entries.length}{' '}
                                            {s.entries.length === 1 ? 'slide' : 'slides'} ·{' '}
                                            {s.targetWallIds.length}{' '}
                                            {s.targetWallIds.length === 1 ? 'wall' : 'walls'}
                                        </span>
                                        <Status
                                            className="w-24"
                                            icon={s.enabled ? undefined : PauseCircleIcon}
                                        >
                                            {s.enabled ? 'Enabled' : 'Disabled'}
                                        </Status>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </>
    );
}
