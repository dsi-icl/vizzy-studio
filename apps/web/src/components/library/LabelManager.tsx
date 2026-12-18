import { CheckIcon, LockSimpleIcon, PlusIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { labelColours, type Definition } from '~/lib/projectLibrary';
import { $editLibrary } from '~/server/projectLibrary.fns';

import { ResourceTable } from '../ResourceTable';

type Label = Extract<Definition, { kind: 'label' }>;
type Colour = Label['colour'];
// Label hues come from the theme's six token colours, so they follow light and dark.
const colours: Record<Colour, string> = {
    green: 'bg-tk-s',
    blue: 'bg-tk-f',
    amber: 'bg-tk-n',
    purple: 'bg-tk-k',
    red: 'bg-tk-tag',
    grey: 'bg-text-3'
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
                            className="flex min-h-10 items-center gap-2 rounded-ctl px-2 hover:bg-hover has-checked:bg-press"
                        >
                            <input
                                name="labels"
                                type="checkbox"
                                value={item.id}
                                className="accent-accent"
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
            <DialogContent size="lg">
                <DialogHeader closeLabel="Close labels">
                    <DialogTitle>Manage labels</DialogTitle>
                    <DialogDescription className="flex items-center gap-1.5 text-ui">
                        <LockSimpleIcon /> Seen by staff only
                    </DialogDescription>
                </DialogHeader>
                <DialogBody>
                    <div className="grid gap-6 md:grid-cols-2">
                        <div className="min-w-0 space-y-3">
                            <div className="flex items-center justify-between">
                                <span className="text-ui text-text-2">
                                    {labels.length} {labels.length === 1 ? 'label' : 'labels'}
                                </span>
                                <Button
                                    variant="outline"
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
                                                <span className="text-text-2 capitalize">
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
                            <h3 className="text-body font-semibold">
                                {confirm ? 'Remove label' : active ? 'Edit label' : 'Create label'}
                            </h3>
                            {confirm ? (
                                <p>
                                    Remove “{active?.name}” from every project? Other labels stay.
                                </p>
                            ) : (
                                <>
                                    <Field
                                        id="label-name"
                                        label="Name"
                                        error={
                                            duplicate ? 'Another label has this name.' : undefined
                                        }
                                    >
                                        <Input
                                            id="label-name"
                                            value={name}
                                            onChange={(e) => setName(e.target.value)}
                                            placeholder="For example, Needs review"
                                            aria-invalid={duplicate || undefined}
                                            required
                                            maxLength={80}
                                        />
                                    </Field>
                                    <fieldset>
                                        <legend className="mb-2 text-ui font-medium">Colour</legend>
                                        <div className="flex flex-wrap gap-2">
                                            {labelColours.map((c) => (
                                                <label
                                                    key={c}
                                                    title={c}
                                                    className={
                                                        'relative grid size-8 cursor-pointer place-items-center rounded-full outline-accent has-checked:ring-2 has-checked:ring-text has-checked:ring-offset-2 has-checked:ring-offset-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-4 ' +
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
                                                            className="text-raised"
                                                        />
                                                    )}
                                                </label>
                                            ))}
                                        </div>
                                    </fieldset>
                                    <div className="inline-flex max-w-full items-center gap-2 rounded-ctl border border-line-2 px-2 py-1 text-ui wrap-anywhere">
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
                                        {confirm ? 'Cancel' : 'Remove'}
                                    </Button>
                                )}
                                <Button
                                    type="submit"
                                    disabled={
                                        save.isPending || (!confirm && (!name.trim() || duplicate))
                                    }
                                >
                                    {confirm
                                        ? 'Remove label'
                                        : active
                                          ? 'Save changes'
                                          : 'Create label'}
                                </Button>
                            </div>
                        </form>
                    </div>
                </DialogBody>
            </DialogContent>
        </Dialog>
    );
}
