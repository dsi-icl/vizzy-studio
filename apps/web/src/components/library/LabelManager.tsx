import { CheckIcon, LockSimpleIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@repo/ui/components/dialog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { labelColours, type Definition } from '~/lib/projectLibrary';
import { $editLibrary } from '~/server/projectLibrary.fns';

import { ResourceTable } from '../ResourceTable';
import { field } from './ProjectLibrary';

type Label = Extract<Definition, { kind: 'label' }>;
type Colour = Label['colour'];
const colours: Record<Colour, string> = {
    green: 'bg-emerald-500',
    blue: 'bg-sky-500',
    amber: 'bg-amber-500',
    purple: 'bg-purple-500',
    red: 'bg-rose-500',
    grey: 'bg-zinc-400'
};
export function LabelDot({ colour }: { colour: Colour }) {
    return (
        <span
            aria-hidden
            className={'inline-block size-2 shrink-0 rounded-full ' + colours[colour]}
        />
    );
}
export function LabelPicker({ items }: { items: Definition[] }) {
    return (
        <fieldset className="grid max-h-60 gap-1 overflow-auto">
            <legend className="mb-2 font-medium">Choose one or more labels</legend>
            {items.map(
                (item) =>
                    item.kind === 'label' && (
                        <label
                            key={item.id}
                            className="flex items-center gap-2 rounded-md p-2 hover:bg-muted has-checked:bg-muted"
                        >
                            <input
                                name="labels"
                                type="checkbox"
                                value={item.id}
                                className="accent-foreground"
                            />
                            <LabelDot colour={item.colour} />
                            {item.name}
                        </label>
                    )
            )}
        </fieldset>
    );
}

export function LabelManager({
    items,
    initial,
    close,
    removed
}: {
    items: Definition[];
    initial?: Label;
    close: () => void;
    removed: (id: string) => void;
}) {
    const client = useQueryClient();
    const labels = items.filter((i): i is Label => i.kind === 'label');
    const [active, setActive] = useState(initial);
    const [name, setName] = useState(initial?.name ?? '');
    const [colour, pick] = useState<Colour>(initial?.colour ?? 'green');
    const [confirm, ask] = useState(false);
    function choose(label?: Label) {
        setActive(label);
        setName(label?.name ?? '');
        pick(label?.colour ?? 'green');
        ask(false);
    }
    const save = useMutation({
        mutationFn: () =>
            $editLibrary({
                data: active
                    ? confirm
                        ? { action: 'remove', id: active.id }
                        : { action: 'rename', id: active.id, name, colour }
                    : { action: 'create', item: { kind: 'label', name, colour } }
            }),
        onSuccess: async (id) => {
            await client.invalidateQueries({ queryKey: ['staffLibrary'] });
            if (confirm) removed(id);
            toast.success(confirm ? 'Label removed' : active ? 'Label updated' : 'Label created');
            choose();
        },
        onError: (e) => toast.error(e.message)
    });
    const duplicate = labels.some(
        (l) => l.id !== active?.id && l.name.toLowerCase() === name.trim().toLowerCase()
    );
    return (
        <Dialog
            open
            onOpenChange={(v) => {
                if (!v) close();
            }}
        >
            <DialogContent className="max-h-[90dvh] w-[min(94vw,760px)] space-y-5 overflow-auto p-6 text-sm">
                <div className="flex items-start justify-between">
                    <div>
                        <DialogTitle className="text-xl">Manage labels</DialogTitle>
                        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <LockSimpleIcon /> Visible only to admins and operators
                        </p>
                    </div>
                    <DialogClose aria-label="Close labels">
                        <XIcon size={18} />
                    </DialogClose>
                </div>
                <div className="grid gap-6 border-t border-dashed pt-5 md:grid-cols-2">
                    <div className="min-w-0 space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="font-mono text-xs tracking-widest text-muted-foreground uppercase">
                                Labels · {labels.length}
                            </span>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => choose()}
                                disabled={save.isPending}
                            >
                                <PlusIcon />
                                New label
                            </Button>
                        </div>
                        <div className="max-h-72 overflow-y-auto">
                            <ResourceTable
                                data={labels}
                                getId={(l) => l.id}
                                selected={(l) => l.id === active?.id}
                                columns={[
                                    {
                                        id: 'label',
                                        header: 'Name',
                                        cell: ({ row: { original: l } }) => (
                                            <button
                                                className="flex w-full items-center gap-2 text-left wrap-anywhere"
                                                onClick={() => choose(l)}
                                                disabled={save.isPending}
                                            >
                                                <LabelDot colour={l.colour} />
                                                {l.name}
                                            </button>
                                        )
                                    },
                                    {
                                        id: 'colour',
                                        header: 'Colour',
                                        cell: ({ row }) => (
                                            <span className="text-muted-foreground capitalize">
                                                {row.original.colour}
                                            </span>
                                        )
                                    }
                                ]}
                                empty="Create your first label"
                            />
                        </div>
                    </div>
                    <form
                        className="space-y-4"
                        onSubmit={(e) => {
                            e.preventDefault();
                            if (!save.isPending) save.mutate();
                        }}
                    >
                        <h3 className="font-semibold">
                            {confirm ? 'Remove label' : active ? 'Edit label' : 'Create label'}
                        </h3>
                        {confirm ? (
                            <p>
                                Remove “{active?.name}” from all projects? Other labels will stay in
                                place.
                            </p>
                        ) : (
                            <>
                                <label className="grid gap-1.5">
                                    Label name
                                    <input
                                        className={field}
                                        value={name}
                                        onChange={(e) => setName(e.target.value)}
                                        placeholder="For example, Needs review"
                                        required
                                        maxLength={80}
                                    />
                                </label>
                                {duplicate && (
                                    <p role="alert">This label name is already in use.</p>
                                )}
                                <fieldset>
                                    <legend className="mb-2">Colour</legend>
                                    <div className="flex flex-wrap gap-2">
                                        {labelColours.map((c) => (
                                            <label
                                                key={c}
                                                title={c}
                                                className={
                                                    'relative grid size-8 cursor-pointer place-items-center rounded-full has-checked:ring-2 has-checked:ring-foreground has-checked:ring-offset-2 has-focus-visible:outline-2 ' +
                                                    colours[c]
                                                }
                                            >
                                                <input
                                                    aria-label={c}
                                                    className="absolute inset-0 cursor-pointer opacity-0"
                                                    type="radio"
                                                    name="colour"
                                                    checked={colour === c}
                                                    onChange={() => pick(c)}
                                                />
                                                {colour === c && (
                                                    <CheckIcon
                                                        weight="bold"
                                                        className="text-white"
                                                    />
                                                )}
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>
                                <div className="inline-flex max-w-full items-center gap-2 rounded-md border px-2 py-1 text-xs wrap-anywhere">
                                    <LabelDot colour={colour} />
                                    {name.trim() || 'Preview'}
                                </div>
                            </>
                        )}
                        <div className="flex flex-wrap justify-end gap-2">
                            {active && (
                                <Button
                                    type="button"
                                    variant={confirm ? 'outline' : 'destructive'}
                                    disabled={save.isPending}
                                    onClick={() => ask(!confirm)}
                                >
                                    {confirm ? 'Cancel' : 'Remove…'}
                                </Button>
                            )}
                            <Button
                                type="submit"
                                disabled={
                                    save.isPending || (!confirm && (!name.trim() || duplicate))
                                }
                            >
                                {confirm
                                    ? 'Confirm removal'
                                    : active
                                      ? 'Save changes'
                                      : 'Create label'}
                            </Button>
                        </div>
                    </form>
                </div>
            </DialogContent>
        </Dialog>
    );
}
