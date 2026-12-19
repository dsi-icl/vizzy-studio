import { Button } from '@repo/ui/components/button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { $decideSignageTakeover } from '~/server/signage.fns';
import { signageTakeoversQueryOptions } from '~/server/signage.queries';

const time = (at: number) =>
    new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Signage takeovers waiting for an operator (A09 takeover-request; GAL-66, OPS-77). A request
 * nobody answers expires after 30 minutes and leaves this list; the loop keeps playing.
 */
export function TakeoverQueue() {
    const queryClient = useQueryClient();
    const { data: requests = [] } = useQuery(signageTakeoversQueryOptions());
    const decide = useMutation({
        mutationFn: (input: { wallId: string; requestId: string; allow: boolean }) =>
            $decideSignageTakeover({ data: input }),
        onSuccess: (_, input) =>
            toast.success(
                input.allow ? 'Approved. They are live.' : 'Declined. The loop plays on.'
            ),
        onError: (e: Error) => toast.error('Nothing changed', { description: e.message }),
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['signage', 'takeovers'] })
    });
    if (requests.length === 0) return null;
    return (
        <section aria-labelledby="takeover-queue" className="mb-6">
            <h2 id="takeover-queue" className="mb-2 font-semibold">
                Takeover requests
            </h2>
            <ul className="flex flex-col divide-y divide-line rounded-box border border-line">
                {requests.map((r) => (
                    <li
                        key={r.requestId}
                        className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3"
                    >
                        <span className="min-w-0 flex-1">
                            <span className="block font-medium">
                                {r.requesterName ?? r.requesterEmail ?? 'Someone'} asks to take over{' '}
                                {r.wallName}
                            </span>
                            <span className="block text-ui text-text-2">
                                Replaces {r.loopName ? `the ${r.loopName} loop` : 'the loop'}, which
                                resumes when they stop. Expires at {time(r.expiresAt)}.
                            </span>
                        </span>
                        <Button
                            disabled={decide.isPending}
                            onClick={() =>
                                decide.mutate({
                                    wallId: r.wallId,
                                    requestId: r.requestId,
                                    allow: true
                                })
                            }
                        >
                            Approve
                        </Button>
                        <Button
                            variant="outline"
                            disabled={decide.isPending}
                            onClick={() =>
                                decide.mutate({
                                    wallId: r.wallId,
                                    requestId: r.requestId,
                                    allow: false
                                })
                            }
                        >
                            Decline
                        </Button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
