import { CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react';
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
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';

import { StudioBarActions } from '../StudioShell';
import { WallBindingBar } from '../WallBindingBar';

const time = (at: Date) => at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * The editor's part of the Studio bar (prototype `VK.studioBar`): the save note ("Saved 14:02",
 * "Unsaved changes"), *Show on wall* or the LIVE state (S15, decision 8) and *Save version* with
 * its note, which ⌘S opens too (STU-P-46, decision 2).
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
            e.preventDefault();
            if (useEditorStore.getState().saveStatus !== 'saving') setOpen(true);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [canEdit]);

    const note =
        saveStatus === 'saving' ? (
            <>
                <CircleNotchIcon className="size-4 animate-spin" aria-hidden /> Saving…
            </>
        ) : saveStatus === 'error' ? (
            <span className="flex items-center gap-1.5 text-err">
                <WarningCircleIcon className="size-4" aria-hidden /> Not saved
            </span>
        ) : saveStatus === 'dirty' ? (
            'Unsaved changes'
        ) : savedAt ? (
            'Saved ' + time(savedAt)
        ) : (
            'Saved'
        );

    return (
        <StudioBarActions>
            <output
                aria-live="polite"
                className="flex items-center gap-1.5 text-text-2 max-lg:hidden"
            >
                {note}
            </output>
            <WallBindingBar engine={engine} boundWallId={boundWallId} />
            {canEdit && (
                <Button
                    variant={
                        saveStatus === 'dirty' || saveStatus === 'error' ? 'default' : 'outline'
                    }
                    disabled={saveStatus === 'saving'}
                    aria-keyshortcuts="Meta+S"
                    title="Save version · ⌘S"
                    onClick={() => setOpen(true)}
                >
                    Save version
                </Button>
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
    const asked = useRef(false);

    useEffect(() => {
        if (!asked.current) return;
        if (saveStatus === 'saved' || saveStatus === 'idle') onClose();
    }, [saveStatus, onClose]);

    const save = () => {
        asked.current = true;
        useEditorStore.getState().saveProject(note.trim() || 'Saved from the editor');
    };
    const failed = asked.current && saveStatus === 'error';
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
