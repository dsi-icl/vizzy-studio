import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup
} from '@repo/ui/components/resizable';
import { useMediaQuery } from '@repo/ui/hooks/use-media-query';
import { preferences } from '@repo/ui/lib/browser-storage';
import { createContext, use, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { StudioMode } from '~/lib/studioLinks';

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

/**
 * Whether the one left panel is hidden (Source's *Hide files*, the editor's slides toggle), kept
 * per person (decision 55). Null in Split and on phones, where it always shows.
 */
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
    const hidden = mode !== 'split' && !phone && hiddenPref;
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
            <FilesPanel value={mode !== 'split' && !phone ? panel : null}>
                {/* One structure for every state, so hiding the files or crossing the phone
                    breakpoint never remounts the page's work (its open file and editor). */}
                <ResizablePanelGroup
                    orientation="horizontal"
                    remember="studio-left"
                    panelIds={hidden ? ['studio-work'] : ['studio-left', 'studio-work']}
                    className="max-md:flex-col! max-md:overflow-y-auto! max-md:[&>[data-panel]]:flex-none!"
                >
                    {!hidden && (
                        <>
                            <ResizablePanel
                                id="studio-left"
                                defaultSize={256}
                                minSize={188}
                                maxSize="45%"
                                groupResizeBehavior="preserve-pixel-size"
                            >
                                <aside
                                    aria-label={mode === 'source' ? 'Files' : 'Slides'}
                                    className="h-full min-h-0 border-r border-line bg-panel max-md:h-60 max-md:border-r-0 max-md:border-b"
                                >
                                    {left}
                                </aside>
                            </ResizablePanel>
                            <ResizableHandle
                                aria-label="Resize left panel"
                                className="max-md:hidden"
                            />
                        </>
                    )}
                    <ResizablePanel id="studio-work" minSize={320}>
                        <div className="h-full min-h-0 min-w-0 max-md:min-h-120">{children}</div>
                    </ResizablePanel>
                </ResizablePanelGroup>
            </FilesPanel>
        </FilesSlot>
    );
}
