import { CodeIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@repo/ui/components/dialog';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { TipButton } from '@repo/ui/components/tip-button';
import { useState } from 'react';

import { Row } from '~/components/editor/AppearanceFields';
import {
    NewScreenFile,
    ScreenProgramFields,
    screenUsage,
    useScreenCatalog
} from '~/components/ScreenPrograms';
import { useEditorStore } from '~/lib/editorStore';
import { valuesFor } from '~/lib/programParameters';
import type { ScreenProgram } from '~/lib/types';

/**
 * *Add from Code* (prototype S05/add-from-code): inserts a slide after the current one whose
 * background is a screen program from this project.
 */
export function AddFromCode({ project, id }: { project: string; id: string }) {
    const slide = useEditorStore((s) => s.slides.find((x) => x.id === id));
    const [open, setOpen] = useState(false);
    const { catalog, error, busy, create, branch } = useScreenCatalog(project, open);
    const [draft, setDraft] = useState<ScreenProgram>();
    const [problem, setProblem] = useState('');
    const entry = catalog?.entries.find((e) => e.name === draft?.name);

    function insert() {
        try {
            if (!draft || !entry || entry.error) throw Error('Choose a valid screen program.');
            valuesFor(entry.fields, draft.parameters);
            useEditorStore.getState().addSlide(draft);
            setOpen(false);
        } catch (e) {
            setProblem((e as Error).message);
        }
    }
    if (!slide) return null;
    return (
        <>
            <TipButton
                tip="Add a slide that runs a screen program"
                aria-label="Add from Code"
                onClick={() => {
                    setDraft(undefined);
                    setProblem('');
                    setOpen(true);
                }}
            >
                <CodeIcon />
            </TipButton>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="flex max-h-[85dvh] w-[calc(100vw-2rem)] max-w-md flex-col gap-4 overflow-y-auto p-5 wrap-anywhere sm:p-6">
                    <div className="space-y-1">
                        <DialogTitle>Add slide from Code</DialogTitle>
                        <DialogDescription>
                            Insert a new slide after {slide.name}.
                        </DialogDescription>
                    </div>
                    <Row label="Screen program">
                        <Select
                            items={(catalog?.entries ?? []).map((e) => ({
                                value: e.name,
                                label: e.name
                            }))}
                            value={draft?.name ?? null}
                            disabled={busy || !catalog}
                            onValueChange={(name) => {
                                setProblem('');
                                setDraft(name ? { kind: 'slide', name: String(name) } : undefined);
                            }}
                        >
                            <SelectTrigger aria-label="Screen program" className="w-full">
                                <SelectValue placeholder="Select a program" />
                            </SelectTrigger>
                            <SelectContent align="start">
                                {catalog?.entries.map((e) => (
                                    <SelectItem key={e.path} value={e.name}>
                                        <span className="font-mono">{e.name}</span>
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Row>
                    {draft && entry && !entry.error && (
                        <ScreenProgramFields
                            project={project}
                            branch={branch}
                            entry={entry}
                            value={draft}
                            used={screenUsage(catalog, entry.name)}
                            onChange={setDraft}
                        />
                    )}
                    <details>
                        <summary className="cursor-pointer">Create a new screen file</summary>
                        <div className="mt-2">
                            <NewScreenFile
                                disabled={busy || !catalog}
                                onCreate={async (name) => {
                                    try {
                                        await create(name);
                                        setDraft({ kind: 'slide', name });
                                    } catch (e) {
                                        setProblem((e as Error).message);
                                    }
                                }}
                            />
                        </div>
                    </details>
                    {(problem || entry?.error || error) && (
                        <p role="alert" className="text-err">
                            {problem || entry?.error || error}
                        </p>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button variant="outline" onClick={() => setOpen(false)}>
                            Cancel
                        </Button>
                        <Button onClick={insert} disabled={busy || !entry || !!entry.error}>
                            Insert slide
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
