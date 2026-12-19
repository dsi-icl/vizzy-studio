import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { $adminStopPresentation, $adminWallPresenter } from '~/server/admin.fns';

import type { Presenter, StopPath } from '../server/presentationStop';

/** Who presents what, in words: the person from Studio, or the room's Gallery. */
export function presenterLine(presenter: Presenter) {
    const project = presenter.projectName ?? 'a project';
    const who =
        presenter.source === 'gallery'
            ? 'The Gallery'
            : (presenter.presenterName ?? presenter.presenterEmail ?? 'Someone in Studio');
    return `${who} is presenting ${project} on ${presenter.wallName}.`;
}

/**
 * Ending a presentation without the room (decision 102): it names the wall and who is presenting,
 * says the room won't be asked, and ends exactly what it named. From a wall's page operators and
 * administrators clear the wall; from Studio an administrator stops it to show their own project.
 */
export function StopPresentationDialog({
    wallId,
    wallName,
    via,
    open,
    onOpenChange,
    onStopped
}: {
    wallId: string;
    wallName: string;
    via: StopPath;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onStopped?: (presenter: Presenter) => void;
}) {
    const queryClient = useQueryClient();
    const { data: presenter, isPending } = useQuery({
        queryKey: ['walls', 'presenter', wallId],
        queryFn: () => $adminWallPresenter({ data: { wallId } }),
        enabled: open,
        staleTime: 0
    });
    const stop = useMutation({
        mutationFn: (shown: Presenter) =>
            $adminStopPresentation({ data: { wallId, revision: shown.revision, via } }),
        onSuccess: (stopped) => {
            void queryClient.invalidateQueries({ queryKey: ['walls'] });
            void queryClient.invalidateQueries({ queryKey: ['admin'] });
            toast.success(
                via === 'wall'
                    ? `${stopped.wallName} shows nothing now`
                    : `The presentation on ${stopped.wallName} has stopped`
            );
            onOpenChange(false);
            onStopped?.(stopped);
        },
        onError: (e: Error) => {
            void queryClient.invalidateQueries({ queryKey: ['walls', 'presenter', wallId] });
            toast.error(e.message || 'Could not stop the presentation');
        }
    });
    const consequence =
        via === 'wall'
            ? 'The wall goes dark until someone shows something on it again. The project is not changed.'
            : 'You can then show your project on it.';
    return (
        <ConfirmDialog
            open={open}
            onOpenChange={onOpenChange}
            danger
            title={via === 'wall' ? `Clear what ${wallName} shows?` : 'Stop the presentation?'}
            description={
                isPending
                    ? `Checking what ${wallName} shows…`
                    : presenter
                      ? `${presenterLine(presenter)} The room won’t be asked: it ends now. ${consequence}`
                      : `${wallName} is not presenting anything you can stop here.`
            }
            confirmLabel={via === 'wall' ? 'Clear wall' : 'Stop the presentation'}
            pendingLabel="Stopping…"
            pending={stop.isPending}
            unavailable={!presenter}
            onConfirm={() => presenter && stop.mutate(presenter)}
        />
    );
}
