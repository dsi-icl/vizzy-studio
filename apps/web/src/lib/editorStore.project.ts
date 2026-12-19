import { $getCommit, $getProject } from '../server/projects.fns';
import { EditorEngine } from './editorEngine';
import type { EditorState, SliceHelpers } from './editorStore.types';
import type { LayerWithEditorState, Slide } from './types';

type SliceSet = (
    partial: Partial<EditorState> | ((s: EditorState) => Partial<EditorState>)
) => void;
type SliceGet = () => EditorState;

export function createProjectSlice(_set: SliceSet, get: SliceGet, helpers: SliceHelpers) {
    const set: SliceSet = _set;
    return {
        loadProject: async (projectId: string, commitId: string, slideId: string) => {
            const kept = get();
            if (
                !kept.loading &&
                kept.projectId === projectId &&
                kept.commitId === commitId &&
                kept.activeSlideId &&
                EditorEngine.getInstance().holds(projectId, commitId)
            ) {
                // Back from Source: the slide is still live here, so show it as it is.
                if (kept.activeSlideId !== slideId && kept.slides.some((s) => s.id === slideId))
                    await kept.switchSlide(slideId);
                return;
            }
            helpers.flushMapViewUpdate();
            set({
                loading: true,
                projectId,
                commitId,
                stageId: null,
                stageName: null,
                layers: new Map(),
                selectedLayerIds: [],
                hoveredLayerId: null,
                slides: [],
                activeSlideId: null,
                saveStatus: 'idle',
                headCommitId: null
            });

            const [project, commit] = await Promise.all([
                $getProject({ data: { id: projectId } }),
                $getCommit({ data: { id: commitId } })
            ]);
            if (!project) throw new Error('Project not found');
            if (!commit || commit.projectId !== projectId) {
                throw new Error('Commit does not belong to this project');
            }
            const stage = project.stages.find(({ id }) => id === commit.stageId);
            if (!stage) throw new Error('Commit stage not found');
            if (stage.archivedAt) throw new Error('Archived stages cannot be edited');
            set({
                projectName: project.name,
                workspaceBranch: commit.workspaceBranch,
                stageId: stage.id,
                stageName: stage.name,
                stageLayout: stage.layout,
                stageSnapGrid: stage.snapGrid,
                headCommitId: stage.headCommitId
            });

            const engine = EditorEngine.getInstance();
            engine.clearBufferedHydration();
            engine.joinScope(projectId, commitId, slideId);
            const hydrate = await engine.waitForHydrate();

            if (commit?.content?.slides) {
                const commitSlides = commit.content.slides as Array<{
                    id: string;
                    order: number;
                    name?: string;
                    program?: Slide['program'];
                    layers: LayerWithEditorState[];
                }>;
                const slides: Slide[] = commitSlides.map((s, i) => ({
                    id: s.id,
                    program: s.program,
                    order: s.order ?? i,
                    name: s.name || `Slide ${(s.order ?? i) + 1}`
                }));
                set({ slides });
            }
            if (commit.parentId) {
                const lastSavedCommit = await $getCommit({ data: { id: commit.parentId } });
                if (lastSavedCommit) {
                    set({ parentSaveMessage: lastSavedCommit.message });
                }
            }

            // An empty live slide is authoritative even if the last saved copy has layers.
            get().hydrate(hydrate.layers as LayerWithEditorState[]);
            set({ activeSlideId: slideId, loading: false });
        },

        switchSlide: async (slideId: string) => {
            const { projectId, commitId, activeSlideId } = get();
            if (!projectId || !commitId || slideId === activeSlideId) return;

            helpers.flushMapViewUpdate();

            const engine = EditorEngine.getInstance();
            set({
                loading: true,
                saveStatus: 'idle',
                layers: new Map(),
                selectedLayerIds: [],
                hoveredLayerId: null,
                activeSlideId: slideId
            });

            engine.clearBufferedHydration();
            engine.joinScope(projectId, commitId, slideId);
            const hydrate = await engine.waitForHydrate();

            // An empty live slide is authoritative even if the last saved copy has layers.
            get().hydrate(hydrate.layers as LayerWithEditorState[]);
            set({ activeSlideId: slideId, loading: false });
        }
    };
}
