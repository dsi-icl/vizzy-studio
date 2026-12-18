import type { StageLayout } from '@repo/db/schema';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogClose,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { WallPresetPicker } from '~/components/WallPresetPicker';
import { $createSignageSlideshow } from '~/server/signage.fns';

/**
 * New loop: a name and the wall layout it plays on. Operations may name its owner (decision 4);
 * the owner then builds it in Studio.
 */
export function NewLoopDialog({
    open,
    onOpenChange,
    chooseOwner = false
}: {
    open: boolean;
    onOpenChange: (v: boolean) => void;
    chooseOwner?: boolean;
}) {
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const [name, setName] = useState('');
    const [layout, setLayout] = useState<StageLayout | null>(null);
    const [owner, setOwner] = useState('');
    const create = useMutation({
        mutationFn: () =>
            $createSignageSlideshow({
                data: {
                    name: name.trim(),
                    layout: layout!,
                    defaultDisplayDurationMs: 10_000,
                    defaultGapDurationMs: 0,
                    gapMode: 'hold',
                    ...(owner.trim() ? { owner: owner.trim() } : {})
                }
            }),
        onSuccess: async (created) => {
            await queryClient.invalidateQueries({ queryKey: ['signage', 'slideshows'] });
            void navigate({
                to: '/quarry/signage/$slideshowId',
                params: { slideshowId: created.id }
            });
        },
        onError: (error: Error) => toast.error(error.message)
    });
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="md">
                <DialogHeader>
                    <DialogTitle>New loop</DialogTitle>
                </DialogHeader>
                <form
                    className="contents"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (name.trim() && layout && !create.isPending) create.mutate();
                    }}
                >
                    <DialogBody className="flex flex-col gap-5">
                        <Field id="signage-name" label="Name">
                            <Input
                                id="signage-name"
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                placeholder="Lobby loop"
                                required
                            />
                        </Field>
                        <WallPresetPicker
                            idPrefix="signage-new"
                            value={layout}
                            onChange={(next) => setLayout(next)}
                        />
                        {chooseOwner ? (
                            <Field
                                id="signage-owner"
                                label="Owner"
                                optional
                                help="Their email. The owner builds the loop in Studio and shares it. Leave empty to own it yourself."
                            >
                                <Input
                                    id="signage-owner"
                                    type="email"
                                    value={owner}
                                    onChange={(event) => setOwner(event.target.value)}
                                    placeholder="name@example.org"
                                    autoComplete="off"
                                />
                            </Field>
                        ) : null}
                    </DialogBody>
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="outline" />}>
                            Cancel
                        </DialogClose>
                        <Button
                            type="submit"
                            disabled={!name.trim() || !layout || create.isPending}
                        >
                            Create loop
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
