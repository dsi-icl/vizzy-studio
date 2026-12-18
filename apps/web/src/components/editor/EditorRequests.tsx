import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { replaceAssetInEditor } from '~/lib/editorMediaPlacement';
import { useEditorRequests } from '~/lib/editorRequests';
import { useEditorStore } from '~/lib/editorStore';
import { layerName } from '~/lib/layerNames';

import { AssetLibrary } from '../AssetLibrary';

/**
 * The dialogs editor actions ask for (decision 89): Rename… and Replace… run from the registry,
 * the inspector and the menus alike, and open here.
 */
export function EditorRequests({ projectId }: { projectId: string }) {
    const { rename, replace } = useEditorRequests();
    return (
        <>
            {rename !== null && (
                <RenameLayer
                    key={rename}
                    numericId={rename}
                    onClose={() => useEditorRequests.setState({ rename: null })}
                />
            )}
            {replace !== null && (
                <ReplaceMedia
                    key={replace}
                    projectId={projectId}
                    numericId={replace}
                    onClose={() => useEditorRequests.setState({ replace: null })}
                />
            )}
        </>
    );
}

/** Rename…: the layer's own name in Layers and the inspector. Empty goes back to the default. */
function RenameLayer({ numericId, onClose }: { numericId: number; onClose: () => void }) {
    const layer = useEditorStore((s) => s.layers.get(numericId));
    const [name, setName] = useState(() => (layer ? layerName(layer) : ''));
    const input = useRef<HTMLInputElement>(null);
    if (!layer) return null;
    const fallback = layerName({ ...layer, config: { ...layer.config, label: undefined } });
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent size="sm" initialFocus={input}>
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        useEditorStore
                            .getState()
                            .renameLayer(numericId, name.trim() === fallback ? '' : name);
                        onClose();
                    }}
                >
                    <DialogHeader>
                        <DialogTitle>Rename layer</DialogTitle>
                    </DialogHeader>
                    <DialogBody>
                        <Field
                            id="layer-name"
                            label="Name"
                            help="Leave it empty to use the default name."
                        >
                            <Input
                                id="layer-name"
                                value={name}
                                maxLength={80}
                                placeholder={fallback}
                                ref={input}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </Field>
                    </DialogBody>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button type="submit">Rename</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

/**
 * Replace… (decision 86): choose another image for an image, or another video for a video, from the
 * project's media or a new upload. The layer keeps its box, look, order, name and identity.
 */
function ReplaceMedia({
    projectId,
    numericId,
    onClose
}: {
    projectId: string;
    numericId: number;
    onClose: () => void;
}) {
    const kind = useEditorStore((s) => s.layers.get(numericId)?.type);
    const [busy, setBusy] = useState(false);
    if (kind !== 'image' && kind !== 'video') return null;
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent size="lg">
                <DialogHeader>
                    <DialogTitle>Replace with another {kind}</DialogTitle>
                </DialogHeader>
                <DialogBody>
                    <div
                        className="h-[60vh] overflow-hidden rounded-box border border-line"
                        aria-busy={busy}
                    >
                        <AssetLibrary
                            projectId={projectId}
                            mode="picker"
                            pickerFilter={kind}
                            pickerUpload
                            onSelectAsset={(asset) => {
                                if (busy) return;
                                setBusy(true);
                                void replaceAssetInEditor({ numericId, assetId: asset.id })
                                    .then(onClose)
                                    .catch((error: unknown) => {
                                        if (error instanceof Error && error.name === 'AbortError')
                                            return;
                                        toast.error(
                                            error instanceof Error
                                                ? error.message
                                                : 'Could not replace the file'
                                        );
                                    })
                                    .finally(() => setBusy(false));
                            }}
                        />
                    </div>
                </DialogBody>
            </DialogContent>
        </Dialog>
    );
}
