import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, PlusIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { TipButton } from '@repo/ui/components/tip-button';
import { TooltipProvider } from '@repo/ui/components/tooltip';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';

import { BackgroundPicker } from './BackgroundPicker';
import { DraggableList } from './DraggableList';
import { SlideItem } from './SlideItem';

/**
 * The slide rail (prototype `VK.slideRail`): its head with the slide count, slide undo and redo
 * (separate from the canvas's), *Add from Code* and *Add slide*; then the slides, which select
 * with Shift or ⌘ and drag together.
 */
export function SlideList() {
    const slides = useEditorStore((s) => s.slides);
    const activeSlideId = useEditorStore((s) => s.activeSlideId);
    const selectedSlides = useEditorStore((s) => s.selectedSlides);
    const reorderSlides = useEditorStore((s) => s.reorderSlides);
    const toggleSlideSelection = useEditorStore((s) => s.toggleSlideSelection);
    const switchSlide = useEditorStore((s) => s.switchSlide);
    const copySlide = useEditorStore((s) => s.copySlide);
    const addSlide = useEditorStore((s) => s.addSlide);
    const deleteSlide = useEditorStore((s) => s.deleteSlide);
    const renameSlide = useEditorStore((s) => s.renameSlide);
    const projectId = useEditorStore((s) => s.projectId);
    const navigate = useNavigate();
    const sortedSlides = [...slides].sort((a, b) => a.order - b.order);

    useEffect(() => {
        if (
            !projectId ||
            !activeSlideId ||
            !slides.length ||
            slides.some((s) => s.id === activeSlideId)
        )
            return;
        const { commitId } = useEditorStore.getState();
        if (!commitId) return;
        const slideId = slides[0].id;
        void switchSlide(slideId);
        void navigate({
            to: '/quarry/editor/$projectId/$commitId/$slideId',
            params: { projectId, commitId, slideId },
            search: true,
            replace: true
        });
    }, [projectId, activeSlideId, slides, switchSlide, navigate]);

    const handleDelete = async (slideId: string) => {
        const isActive = activeSlideId === slideId;
        await deleteSlide(slideId);
        if (isActive) {
            const { slides: updatedSlides, commitId } = useEditorStore.getState();
            const next = updatedSlides[0];
            if (next && projectId && commitId) {
                switchSlide(next.id);
                navigate({
                    to: '/quarry/editor/$projectId/$commitId/$slideId',
                    params: { projectId, commitId, slideId: next.id },
                    search: true,
                    replace: true
                });
            }
        }
    };

    const handleSelect = (id: string, shiftKey: boolean, ctrlKey: boolean) => {
        toggleSlideSelection(id, shiftKey, ctrlKey);
        if (!shiftKey && !ctrlKey) {
            switchSlide(id);
            const { commitId } = useEditorStore.getState();
            if (projectId && commitId) {
                navigate({
                    to: '/quarry/editor/$projectId/$commitId/$slideId',
                    params: { projectId, commitId, slideId: id },
                    search: true,
                    replace: true
                });
            }
        }
    };

    const moveSlide = (slideId: string, by: -1 | 1) => {
        const i = sortedSlides.findIndex((x) => x.id === slideId);
        const j = i + by;
        if (i < 0 || j < 0 || j >= sortedSlides.length) return;
        const next = [...sortedSlides];
        [next[i], next[j]] = [next[j], next[i]];
        reorderSlides(next);
    };
    const history = (direction: 'undo' | 'redo') =>
        EditorEngine.getInstance().transformHistory(direction, 'slides');

    return (
        <TooltipProvider>
            <nav aria-label="Slides" className="flex h-full flex-col overflow-hidden">
                <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line pr-2 pl-4">
                    <h2 className="flex-1 font-semibold">
                        Slides <span className="font-normal text-text-2">{slides.length}</span>
                    </h2>
                    <TipButton
                        tip="Undo slide change"
                        aria-label="Undo slide change"
                        onClick={() => history('undo')}
                    >
                        <ArrowCounterClockwiseIcon />
                    </TipButton>
                    <TipButton
                        tip="Redo slide change"
                        aria-label="Redo slide change"
                        onClick={() => history('redo')}
                    >
                        <ArrowClockwiseIcon />
                    </TipButton>
                    {projectId && activeSlideId && (
                        <BackgroundPicker
                            key={activeSlideId}
                            project={projectId}
                            id={activeSlideId}
                            action="add"
                        />
                    )}
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">
                    <DraggableList
                        items={sortedSlides}
                        selectedIds={selectedSlides}
                        onReorder={reorderSlides}
                        onSelect={handleSelect}
                        itemRenderer={(slide, { isSelected }) => (
                            <SlideItem
                                slide={slide}
                                n={sortedSlides.indexOf(slide) + 1}
                                isFirst={sortedSlides[0] === slide}
                                isLast={sortedSlides.at(-1) === slide}
                                onMove={moveSlide}
                                isSelected={isSelected}
                                isActive={activeSlideId === slide.id}
                                onCopySlide={copySlide}
                                onRenameSlide={renameSlide}
                                onDeleteSlide={handleDelete}
                                canDelete={slides.length > 1}
                            />
                        )}
                        overlayRenderer={(slide) => (
                            <SlideItem
                                slide={slide}
                                isSelected={selectedSlides.includes(slide.id)}
                                isActive={activeSlideId === slide.id}
                            />
                        )}
                        multiDragLabel={(count) => (
                            <div className="rounded-ctl border border-line bg-raised p-2 shadow-pop">
                                {count} slides
                            </div>
                        )}
                    />
                    <Button
                        variant="ghost"
                        className="justify-start text-text-2"
                        onClick={() => addSlide()}
                    >
                        <PlusIcon /> Add slide
                    </Button>
                </div>
            </nav>
        </TooltipProvider>
    );
}
