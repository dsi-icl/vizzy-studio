import { CircleNotchIcon, EyeIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { focusInCodePane } from '~/lib/codePane';
import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';

import { StudioBarActions, StudioBarNote, StudioBarSave } from '../StudioShell';
import { WallBindingBar } from '../WallBindingBar';

const time = (at: Date) => at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * The editor's part of the Studio bar (prototype `VK.studioBar`): the save note ("Saved 14:02",
 * "Unsaved changes"), *Show on wall* or the LIVE state (S15, decision 8) and *Save version* with
 * its note, which ⌘S opens too (STU-P-46, decision 2). A project viewer's editor says *View only* instead
 * (decision 100), and shows no *Show on wall*: the server takes wall requests from editors only.
 */
export function EditorBarActions({ canEdit }: { canEdit: boolean }) {
    const { saveStatus, boundWallId } = useEditorStore(
        useShallow((s) => ({ saveStatus: s.saveStatus, boundWallId: s.boundWallId }))
    );
    const [open, setOpen] = useState(false);
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const engine = typeof window === 'undefined' ? null : EditorEngine.getInstance();

    useEffect(() => {
        if (saveStatus === 'saved') setSavedAt(new Date());
    }, [saveStatus]);

    useEffect(() => {
        if (!canEdit) return;
        const onKey = (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 's') return;
            // In Split, the code under the slide saves itself when it has focus.
            if (focusInCodePane()) return;
            e.preventDefault();
            if (useEditorStore.getState().saveStatus !== 'saving') setOpen(true);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [canEdit]);

    const note =
        saveStatus === 'saving' ? (
            <>
                <CircleNotchIcon
                    className="inline size-4 animate-spin align-text-bottom"
                    aria-hidden
                />{' '}
                Saving…
            </>
        ) : saveStatus === 'error' ? (
            <span className="text-err">
                <WarningCircleIcon className="inline size-4 align-text-bottom" aria-hidden /> Not
                saved
            </span>
        ) : saveStatus === 'dirty' ? (
            'Shared draft saved · not a version yet'
        ) : savedAt ? (
            'Saved ' + time(savedAt)
        ) : (
            'Saved'
        );

    return (
        <StudioBarActions>
            {canEdit ? (
                <StudioBarNote title={typeof note === 'string' ? note : undefined}>
                    {note}
                </StudioBarNote>
            ) : (
                <StudioBarNote title="You can look at these slides but not change them">
                    <EyeIcon className="inline size-4 align-text-bottom" aria-hidden /> View only
                </StudioBarNote>
            )}
            {canEdit && <WallBindingBar engine={engine} boundWallId={boundWallId} />}
            {canEdit && (
                <StudioBarSave
                    primary={saveStatus === 'dirty' || saveStatus === 'error'}
                    disabled={saveStatus === 'saving'}
                    title="Save version · ⌘S"
                    onSave={() => setOpen(true)}
                />
            )}
            {open && <SaveVersionDialog onClose={() => setOpen(false)} />}
        </StudioBarActions>
    );
}

/**
 * *Save version* (S05/save-version, S05/save-failed): a short note on what changed, then the
 * slides and settings become a version on this branch. A failed save keeps the draft and says so.
 */
function SaveVersionDialog({ onClose }: { onClose: () => void }) {
    const saveStatus = useEditorStore((s) => s.saveStatus);
    const [note, setNote] = useState('');
    const [asked, setAsked] = useState(false);

    useEffect(() => {
        if (!asked) return;
        if (saveStatus === 'saved' || saveStatus === 'idle') onClose();
    }, [asked, saveStatus, onClose]);

    const save = () => {
        setAsked(true);
        useEditorStore.getState().saveProject(note.trim() || 'Saved from the editor');
    };
    const failed = asked && saveStatus === 'error';
    const saving = saveStatus === 'saving';

    return (
        <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
            <DialogContent size="sm">
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        save();
                    }}
                >
                    <DialogHeader>
                        <DialogTitle>Save version</DialogTitle>
                    </DialogHeader>
                    <DialogBody>
                        <DialogDescription>
                            Keeps the slides and settings as they are now, as a version on this
                            branch. Code is not committed.
                        </DialogDescription>
                        <Field
                            id="version-note"
                            label="What changed"
                            optional
                            error={
                                failed
                                    ? 'Saving did not reach the server. Your draft is safe on this device; try again.'
                                    : undefined
                            }
                        >
                            <Input
                                id="version-note"
                                autoFocus
                                maxLength={200}
                                value={note}
                                placeholder="New title slide, shorter captions"
                                onChange={(e) => setNote(e.target.value)}
                            />
                        </Field>
                    </DialogBody>
                    <DialogFooter>
                        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={saving}>
                            {saving ? 'Saving…' : failed ? 'Try again' : 'Save version'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
