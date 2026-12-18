import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';

/** The editor's keys (prototype `VK.editorKeys` and the shortcuts dialog; decisions 69, 75). */
const GROUPS: { title: string; keys: [string, string][] }[] = [
    {
        title: 'Tools',
        keys: [
            ['V', 'Select'],
            ['T', 'Text'],
            ['R', 'Rectangle'],
            ['O', 'Oval'],
            ['P', 'Draw'],
            ['E', 'Eraser, on a selected drawn line'],
            ['M', 'Media'],
            ['W', 'Web page'],
            ['L', 'Live element'],
            ['G', 'Grid']
        ]
    },
    {
        title: 'Selection',
        keys: [
            ['Shift or ⌘ click', 'Add to the selection'],
            ['Arrows', 'Move 10 px, or one grid step with snap on'],
            ['Shift + arrows', 'Resize'],
            ['Delete or Backspace', 'Delete'],
            ['Esc', 'Deselect, or leave the tool'],
            ['⌘C · ⌘V', 'Copy and paste']
        ]
    },
    {
        title: 'Editing',
        keys: [
            ['⌘Z', 'Undo'],
            ['⇧⌘Z or ⌘Y', 'Redo'],
            ['⌘S', 'Save version'],
            ['⌘E', 'Switch between slides and source'],
            ['?', 'These keys']
        ]
    }
];

export function EditorShortcuts({
    open,
    onOpenChange
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="md">
                <DialogHeader>
                    <DialogTitle>Keyboard shortcuts</DialogTitle>
                </DialogHeader>
                <DialogBody className="grid gap-6 sm:grid-cols-2">
                    {GROUPS.map((group) => (
                        <section key={group.title} className="flex flex-col gap-2">
                            <h3 className="font-semibold">{group.title}</h3>
                            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                                {group.keys.map(([key, what]) => (
                                    <div key={key} className="contents">
                                        <dt>
                                            <kbd className="rounded-ctl border border-line-2 bg-field px-1.5 font-mono whitespace-nowrap">
                                                {key}
                                            </kbd>
                                        </dt>
                                        <dd className="text-text-2">{what}</dd>
                                    </div>
                                ))}
                            </dl>
                        </section>
                    ))}
                </DialogBody>
            </DialogContent>
        </Dialog>
    );
}
