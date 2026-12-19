import { FolderIcon } from '@phosphor-icons/react';
import { Field } from '@repo/ui/components/field';
import { PickOrCreate, type PickOption } from '@repo/ui/components/pick-or-create';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { toast } from 'sonner';

import { defaultLabelColour, type Definition } from '~/lib/projectLibrary';
import { $editLibrary } from '~/server/projectLibrary.fns';

import { LabelDot } from './LabelManager';

type Collection = Extract<Definition, { kind: 'collection' }>;

/** Collections in tree order, each with its depth. */
function collectionTree(items: Definition[]) {
    const all = items.filter((i): i is Collection => i.kind === 'collection');
    const out: { item: Collection; depth: number; path: string }[] = [];
    const walk = (parent: string | undefined, depth: number, above: string) => {
        for (const c of all.filter((c) => (c.parent ?? undefined) === parent)) {
            const path = above ? above + ' / ' + c.name : c.name;
            out.push({ item: c, depth, path });
            walk(c.id, depth + 1, path);
        }
    };
    walk(undefined, 0, '');
    return out;
}

/** Make a label or collection in place, as Manage labels and New collection would. */
function useCreate(onCreated: (id: string) => void) {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (item: Parameters<typeof $editLibrary>[0]['data'] & { action: 'create' }) =>
            $editLibrary({ data: item }),
        onSuccess: async (id, { item }) => {
            await client.invalidateQueries({ queryKey: ['staffLibrary'] });
            toast.success(
                (item.kind === 'label' ? 'Label ' : 'Collection ') + item.name + ' created'
            );
            onCreated(id);
        },
        onError: (e) => toast.error(e.message)
    });
}

/** Labels for a selection: pick several, or type a new one (default colour) to make and pick it. */
export function LabelPicker({
    items,
    chosen,
    onChange
}: {
    items: Definition[];
    chosen: string[];
    onChange: (ids: string[]) => void;
}) {
    const create = useCreate((id) => onChange([...chosen, id]));
    const options: PickOption[] = items.flatMap((i) =>
        i.kind === 'label'
            ? [{ value: i.id, label: i.name, icon: <LabelDot colour={i.colour} /> }]
            : []
    );
    return (
        <PickOrCreate
            label="Find or name a label"
            options={options}
            isSelected={(id) => chosen.includes(id)}
            onPick={(id) =>
                onChange(chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id])
            }
            onCreate={(name) =>
                create.mutate({
                    action: 'create',
                    item: { kind: 'label', name, colour: defaultLabelColour }
                })
            }
            canCreate={(name) => name.length <= 80}
            disabled={create.isPending}
        />
    );
}

/** One collection for a selection, or a new one made in place with a quiet Inside choice. */
export function CollectionPicker({
    items,
    chosen,
    onChange
}: {
    items: Definition[];
    chosen: string | undefined;
    onChange: (id: string) => void;
}) {
    const id = useId();
    const [inside, setInside] = useState('');
    const create = useCreate(onChange);
    const tree = collectionTree(items);
    const insideItems = [
        { value: '', label: 'Top level' },
        ...tree.map(({ item, path }) => ({ value: item.id, label: path }))
    ];
    return (
        <PickOrCreate
            label="Find or name a collection"
            options={tree.map(({ item, depth, path }) => ({
                value: item.id,
                label: item.name,
                keywords: path,
                depth,
                icon: <FolderIcon className="size-4 shrink-0" aria-hidden />
            }))}
            isSelected={(c) => c === chosen}
            onPick={onChange}
            onCreate={(name) =>
                create.mutate({
                    action: 'create',
                    item: { kind: 'collection', name, parent: inside || undefined }
                })
            }
            canCreate={(name) => name.length <= 80}
            disabled={create.isPending}
            createExtra={
                tree.length ? (
                    <Field id={id} label="Inside">
                        <Select
                            items={insideItems}
                            value={inside}
                            onValueChange={(v) => setInside(String(v ?? ''))}
                        >
                            <SelectTrigger id={id} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {insideItems.map((i) => (
                                    <SelectItem key={i.value} value={i.value}>
                                        {i.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                ) : null
            }
        />
    );
}
