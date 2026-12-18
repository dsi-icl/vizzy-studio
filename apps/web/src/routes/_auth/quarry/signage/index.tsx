import { PlusIcon, SlideshowIcon } from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { EmptyState } from '@repo/ui/components/feedback';
import { PageHead } from '@repo/ui/components/page-head';
import { Status } from '@repo/ui/components/status';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';

import { glyphSize } from '~/components/operations/walls';
import { loopLength, loopStatus } from '~/components/signage/loop';
import { NewLoopDialog } from '~/components/signage/NewLoopDialog';
import { managesAllSignage } from '~/lib/signageAccess';
import { signageSlideshowsQueryOptions } from '~/server/signage.queries';

export const Route = createFileRoute('/_auth/quarry/signage/')({
    loader: ({ context }) => context.queryClient.ensureQueryData(signageSlideshowsQueryOptions()),
    component: SignageLoops,
    head: () => ({ meta: [{ title: 'Signage loops · Studio · Vizzy Studio' }] })
});

/** S16: the loops you own or that are shared with you. Operations schedules them (A09). */
function SignageLoops() {
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const { data: loops } = useSuspenseQuery(signageSlideshowsQueryOptions());
    const [creating, setCreating] = useState(false);
    const mine = loops.filter((loop) => loop.createdBy === user?.email);
    const shared = loops.filter((loop) => loop.createdBy !== user?.email);
    const list = (title: string, items: typeof loops) =>
        items.length ? (
            <section aria-label={title} className="flex flex-col gap-2">
                <h2 className="text-body font-semibold">{title}</h2>
                <ul className="flex flex-col divide-y divide-line rounded-box border border-line">
                    {items.map((loop) => {
                        const status = loopStatus(loop);
                        return (
                            <li key={loop.id}>
                                <Link
                                    to="/quarry/signage/$slideshowId"
                                    params={{ slideshowId: loop.id }}
                                    className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 outline-accent hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2"
                                >
                                    <span className="grid w-20 shrink-0 place-items-center">
                                        <WallGlyph
                                            wall={loop.layout}
                                            size={glyphSize(loop.layout, 80, 28)}
                                        />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate font-medium">
                                            {loop.name}
                                        </span>
                                        <span className="block text-ui text-text-2">
                                            {loop.createdBy === user?.email
                                                ? 'Yours'
                                                : `Owned by ${loop.createdBy}`}
                                        </span>
                                    </span>
                                    <span className="text-ui text-text-2">
                                        {loop.entries.length}{' '}
                                        {loop.entries.length === 1 ? 'slide' : 'slides'} ·{' '}
                                        {loopLength(loop)}
                                    </span>
                                    <Status className="w-44" tone={status.tone}>
                                        {status.label}
                                    </Status>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            </section>
        ) : null;
    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 pt-8 pb-12 max-sm:px-4">
                <PageHead
                    title="Signage loops"
                    description="Loops of released slides from your projects. Operations chooses where and when they play."
                    actions={
                        <Button onClick={() => setCreating(true)}>
                            <PlusIcon /> New loop
                        </Button>
                    }
                />
                <NewLoopDialog open={creating} onOpenChange={setCreating} />
                {loops.length === 0 ? (
                    <EmptyState
                        icon={SlideshowIcon}
                        title="No loops yet"
                        body="Make a loop from the released slides of projects you own, then ask Operations to schedule it."
                        action={
                            <Button variant="outline" onClick={() => setCreating(true)}>
                                New loop
                            </Button>
                        }
                    />
                ) : (
                    <>
                        {list('Your loops', mine)}
                        {list(
                            managesAllSignage(user) ? 'Other people’s loops' : 'Shared with you',
                            shared
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
