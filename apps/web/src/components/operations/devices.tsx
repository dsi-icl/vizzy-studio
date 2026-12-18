import {
    DeviceMobileIcon,
    DotsThreeIcon,
    GameControllerIcon,
    MonitorIcon,
    TrashIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { Status } from '@repo/ui/components/status';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { $adminDeleteDevice } from '~/server/admin.fns';

export const KIND_NAME = { wall: 'Screen', gallery: 'Gallery tablet', controller: 'Controller' };
export const KIND_ICON = {
    wall: MonitorIcon,
    gallery: DeviceMobileIcon,
    controller: GameControllerIcon
};

export function deviceState(
    device: { status: string; kind: string; lastSeenAt?: number | null },
    connected: boolean | null
) {
    if (device.status === 'pending') return <Status tone="warn">Awaiting enrolment</Status>;
    if (device.status === 'revoked') return <Status tone="err">Revoked</Status>;
    if (connected === true) return <Status>Connected</Status>;
    if (connected === false) return <Status tone="warn">Not connected</Status>;
    return <Status>Enrolled</Status>;
}

export function ForgetDevice({
    device,
    wallId
}: {
    device: { id: string; kind: string; label?: string | null };
    wallId?: string | null;
}) {
    const queryClient = useQueryClient();
    const [confirm, setConfirm] = useState(false);
    const name = device.label || KIND_NAME[device.kind as keyof typeof KIND_NAME] || 'Device';
    const forget = useMutation({
        mutationFn: () => $adminDeleteDevice({ data: { id: device.id } }),
        onSuccess: async () => {
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['admin', 'devices'] }),
                queryClient.invalidateQueries({ queryKey: ['admin', 'walls'] })
            ]);
            toast.success(`${name} forgotten`);
            setConfirm(false);
        },
        onError: (e: Error) => toast.error(e.message || 'Could not forget the device')
    });
    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${name}`} />
                    }
                >
                    <DotsThreeIcon weight="bold" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                    {wallId ? (
                        <DropdownMenuItem
                            render={<Link to="/admin/walls/$wallId" params={{ wallId }} />}
                        >
                            <MonitorIcon />
                            Open its wall
                        </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
                        <TrashIcon />
                        Forget device
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={confirm}
                onOpenChange={setConfirm}
                title={`Forget ${name}?`}
                description={`Device ${device.id} is removed from Vizzy. To use it again, enrol it again by scanning its code.`}
                confirmLabel="Forget device"
                danger
                pending={forget.isPending}
                onConfirm={() => forget.mutate()}
            />
        </>
    );
}
