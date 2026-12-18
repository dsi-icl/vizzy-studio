import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup
} from '@repo/ui/components/resizable';
import { useMediaQuery } from '@repo/ui/hooks/use-media-query';
import { preferences } from '@repo/ui/lib/browser-storage';
import { createContext, use, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { StudioMode } from './StudioShell';

/**
 * The work area under the Studio bar in Slides, Split and Source (decision 72): one left panel,
 * one width and one handle in every mode, remembered per person (decision 55); only its content
 * changes. Slides shows the slide list, Source the file explorer, and Split both, slides above and
 * files below with a movable divider. The page's work fills the rest.
 *
 * The file explorer is put in by the Source workspace with `<StudioFiles>`, so the same component
 * serves Source and Split.
 */
const FilesSlot = createContext<HTMLElement | null>(null);

/** Renders the file explorer into the left panel's files area. */
export function StudioFiles({ children }: { children: ReactNode }) {
    const slot = use(FilesSlot);
    return slot ? createPortal(children, slot) : null;
}

const FilesPanel = createContext<{ hidden: boolean; toggle: () => void } | null>(null);

/** Source's *Hide files*: whether the left panel is hidden, kept per person (decision 55). */
export function useFilesPanel() {
    return use(FilesPanel);
}

const HIDDEN_KEY = 'studio-files-hidden';

export function StudioWorkspace({
    mode,
    slides,
    children
}: {
    mode: StudioMode;
    /** The slide list, in Slides and Split. */
    slides?: ReactNode;
    children: ReactNode;
}) {
    const [files, setFiles] = useState<HTMLElement | null>(null);
    const phone = useMediaQuery('(max-width: 767px)');
    const [hiddenPref, setHidden] = useState(
        () => typeof window !== 'undefined' && preferences.getItem(HIDDEN_KEY) === '1'
    );
    const hidden = mode === 'source' && !phone && hiddenPref;
    const panel = {
        hidden,
        toggle: () => {
            preferences.setItem(HIDDEN_KEY, hidden ? '0' : '1');
            setHidden(!hidden);
        }
    };
    const filesArea = (
        <section
            ref={setFiles}
            aria-label="Files"
            className="flex h-full min-h-0 flex-col overflow-hidden"
        />
    );
    const left =
        mode === 'split' ? (
            <ResizablePanelGroup
                orientation="vertical"
                remember="studio-left-split"
                aria-label="Slides and files"
            >
                <ResizablePanel id="studio-left-slides" defaultSize="50%" minSize={120}>
                    <div className="h-full min-h-0 overflow-hidden">{slides}</div>
                </ResizablePanel>
                <ResizableHandle aria-label="Resize slides and files" />
                <ResizablePanel id="studio-left-files" minSize={120}>
                    {filesArea}
                </ResizablePanel>
            </ResizablePanelGroup>
        ) : mode === 'slides' ? (
            <div className="h-full min-h-0 overflow-hidden">{slides}</div>
        ) : (
            filesArea
        );
    return (
        <FilesSlot value={files}>
            <FilesPanel value={mode === 'source' && !phone ? panel : null}>
                {hidden ? (
                    <div className="h-full min-h-0 min-w-0">{children}</div>
                ) : phone ? (
                    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
                        <aside
                            aria-label={mode === 'source' ? 'Files' : 'Slides'}
                            className="h-60 shrink-0 border-b border-line bg-panel"
                        >
                            {left}
                        </aside>
                        <div className="min-h-120 flex-1">{children}</div>
                    </div>
                ) : (
                    <ResizablePanelGroup
                        orientation="horizontal"
                        remember="studio-left"
                        panelIds={['studio-left', 'studio-work']}
                    >
                        <ResizablePanel
                            id="studio-left"
                            defaultSize={256}
                            minSize={188}
                            maxSize="45%"
                            groupResizeBehavior="preserve-pixel-size"
                        >
                            <aside
                                aria-label={mode === 'source' ? 'Files' : 'Slides'}
                                className="h-full min-h-0 border-r border-line bg-panel"
                            >
                                {left}
                            </aside>
                        </ResizablePanel>
                        <ResizableHandle aria-label="Resize left panel" />
                        <ResizablePanel id="studio-work" minSize={320}>
                            <div className="h-full min-h-0 min-w-0">{children}</div>
                        </ResizablePanel>
                    </ResizablePanelGroup>
                )}
            </FilesPanel>
        </FilesSlot>
    );
}
