import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup
} from '@repo/ui/components/resizable';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useParams, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { usePanelRef } from 'react-resizable-panels';

import { AssetLibraryPanel } from '~/components/AssetLibraryPanel';
import { LayerList } from '~/components/LayerList';
import { MainBoard } from '~/components/MainBoard';
import { ParametersPanel } from '~/components/ParametersPanel';
import { SlideList } from '~/components/SlideList';
import { SourceWorkspace } from '~/components/SourceWorkspace';
import { lastEditMode } from '~/components/StudioShell';
import { StudioWorkspace } from '~/components/StudioWorkspace';
import { useFontsState } from '~/hooks/useFonts';
import { EditorColourPaletteProvider } from '~/lib/editorColourPalette';
import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { commitQueryOptions, projectQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/editor/$projectId/$commitId/$slideId')({
    loader: async ({ context, params }) => {
        const [project, commit] = await Promise.all([
            context.queryClient.ensureQueryData(projectQueryOptions(params.projectId)),
            context.queryClient.ensureQueryData(commitQueryOptions(params.commitId))
        ]);
        if (!project || commit.projectId !== params.projectId) {
            throw new Error('Commit does not belong to this project');
        }
        const stage = project.stages.find(({ id }) => id === commit.stageId);
        if (!stage) throw new Error('Commit stage not found');
        if (stage.archivedAt) throw new Error('Archived stages cannot be edited');
        return {
            projectName: project.name,
            stageName: stage.name
        };
    },
    head: ({ loaderData }) => ({
        meta: [
            {
                title: `Editor · ${loaderData?.stageName ? `${loaderData.stageName} / ` : ''}${
                    loaderData?.projectName ?? 'Project'
                } · Vizzy Studio`
            }
        ]
    }),
    component: SlideEditor
});

function SlideEditor() {
    const { projectId, commitId, slideId } = useParams({
        from: '/_auth/quarry/editor/$projectId/$commitId/$slideId'
    });
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));

    if (project.customRenderUrl) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
                <h2 className="text-xl font-semibold">Vizzy Studio Editor Unavailable</h2>
                <p className="max-w-md text-muted-foreground">
                    This project uses a custom render URL and cannot be edited with the built-in
                    editor.
                </p>
                <Link
                    to="/quarry/projects/$projectId"
                    params={{ projectId }}
                    className="text-sm text-primary underline underline-offset-4"
                >
                    Back to project settings
                </Link>
            </div>
        );
    }

    return <SlideEditorFontsGate projectId={projectId} commitId={commitId} slideId={slideId} />;
}

function SlideEditorFontsGate(props: { projectId: string; commitId: string; slideId: string }) {
    const { ready, failed, retry } = useFontsState(props.projectId);

    return (
        <div className="relative h-full">
            <div className="h-full" inert={!ready}>
                <SlideEditorInner {...props} />
            </div>
            {!ready && (
                <output className="absolute inset-0 z-50 flex items-center justify-center bg-background text-muted-foreground">
                    {failed ? (
                        <span>
                            Could not load project fonts.{' '}
                            <button
                                type="button"
                                className="text-primary underline"
                                onClick={retry}
                            >
                                Retry
                            </button>
                        </span>
                    ) : (
                        'Loading project fonts...'
                    )}
                </output>
            )}
        </div>
    );
}

function SlideEditorInner({
    projectId,
    commitId,
    slideId
}: {
    projectId: string;
    commitId: string;
    slideId: string;
}) {
    const search = useSearch({ from: '/_auth/quarry/editor' });
    const mode = search.mode ?? (lastEditMode(projectId) === 'split' ? 'split' : 'slides');
    const { data: commit } = useSuspenseQuery(commitQueryOptions(commitId));
    const branch = commit.workspaceBranch ?? null;
    const loadProject = useEditorStore((s) => s.loadProject);

    const [hasInitialisedParams, setHasInitialisedParams] = useState(false);
    const layerPanelRef = usePanelRef();
    const paramsPanelRef = usePanelRef();
    const mediaPanelRef = usePanelRef();
    const [layersCollapsed, setLayersCollapsed] = useState(false);
    const [paramsCollapsed, setParamsCollapsed] = useState(true);
    const [mediaCollapsed, setMediaCollapsed] = useState(false);
    const titleBarSize = 42;

    // Load project from commit DAG on mount (slideId only used for initial load)
    useEffect(() => {
        loadProject(projectId, commitId, slideId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId, commitId, loadProject]);

    // Leave the live scope when navigating away from the editor
    useEffect(() => {
        return () => {
            useEditorStore.setState((state) => ({ placementEpoch: state.placementEpoch + 1 }));
            EditorEngine.getInstance().leaveScope();
        };
    }, []);

    // Ctrl+S keyboard shortcut for manual save
    const handleKeyboardSave = useCallback((e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault();
            const { saveStatus, saveProject: save } = useEditorStore.getState();
            if (saveStatus === 'dirty') {
                save('Manual save');
            }
        }
    }, []);

    useEffect(() => {
        window.addEventListener('keydown', handleKeyboardSave);
        return () => window.removeEventListener('keydown', handleKeyboardSave);
    }, [handleKeyboardSave]);

    useEffect(() => {
        if (hasInitialisedParams) return;
        if (paramsCollapsed && paramsPanelRef.current) {
            paramsPanelRef.current.collapse();
            setHasInitialisedParams(true);
        }
    }, [hasInitialisedParams, paramsCollapsed, paramsPanelRef]);

    const panels = (
        <ResizablePanelGroup
            orientation="horizontal"
            className="h-full min-h-0 w-full overflow-hidden font-sans text-foreground"
        >
            <ResizablePanel className="min-h-0 overflow-hidden">
                <MainBoard />
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel defaultSize={300} minSize={200} className="min-h-0 overflow-hidden">
                <ResizablePanelGroup
                    orientation="vertical"
                    className="h-full min-h-0 overflow-hidden border-t border-border bg-card/50"
                >
                    <ResizablePanel
                        collapsible
                        collapsedSize={titleBarSize}
                        minSize={titleBarSize}
                        panelRef={layerPanelRef}
                        onResize={({ inPixels }) => setLayersCollapsed(inPixels <= titleBarSize)}
                    >
                        <LayerList
                            titleBarSize={titleBarSize}
                            collapsed={layersCollapsed}
                            onCollapse={() => layerPanelRef.current?.collapse()}
                            onExpand={() => layerPanelRef.current?.expand()}
                        />
                    </ResizablePanel>
                    <ResizableHandle withHandle />
                    <ResizablePanel
                        collapsible
                        collapsedSize={titleBarSize}
                        minSize={titleBarSize}
                        panelRef={paramsPanelRef}
                        onResize={({ inPixels }) => setParamsCollapsed(inPixels <= titleBarSize)}
                    >
                        <ParametersPanel
                            titleBarSize={titleBarSize}
                            collapsed={paramsCollapsed}
                            onCollapse={() => paramsPanelRef.current?.collapse()}
                            onExpand={() => paramsPanelRef.current?.expand()}
                        />
                    </ResizablePanel>
                    <ResizableHandle withHandle />
                    <ResizablePanel
                        collapsible
                        collapsedSize={titleBarSize}
                        minSize={titleBarSize}
                        panelRef={mediaPanelRef}
                        onResize={({ inPixels }) => setMediaCollapsed(inPixels <= titleBarSize)}
                    >
                        <AssetLibraryPanel
                            projectId={projectId}
                            titleBarSize={titleBarSize}
                            collapsed={mediaCollapsed}
                            onCollapse={() => mediaPanelRef.current?.collapse()}
                            onExpand={() => mediaPanelRef.current?.expand()}
                        />
                    </ResizablePanel>
                </ResizablePanelGroup>
            </ResizablePanel>
        </ResizablePanelGroup>
    );

    // Slides and Split share the Studio's one left panel (decision 72). In Split, the chosen file's
    // source opens under the slide.
    return (
        <EditorColourPaletteProvider>
            <StudioWorkspace mode={mode} slides={<SlideList titleBarSize={titleBarSize} />}>
                {mode === 'split' ? (
                    <ResizablePanelGroup orientation="vertical" remember="studio-split">
                        <ResizablePanel id="split-slide" defaultSize="60%" minSize={160}>
                            {panels}
                        </ResizablePanel>
                        <ResizableHandle aria-label="Resize slide and source" />
                        <ResizablePanel id="split-source" minSize={160}>
                            <SourceWorkspace projectId={projectId} branch={branch} embedded />
                        </ResizablePanel>
                    </ResizablePanelGroup>
                ) : (
                    panels
                )}
            </StudioWorkspace>
        </EditorColourPaletteProvider>
    );
}
