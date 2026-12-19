import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, PlusIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { TipButton } from '@repo/ui/components/tip-button';
import { TooltipProvider } from '@repo/ui/components/tooltip';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useMemo } from 'react';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { useSlideStills } from '~/lib/slideStills';
import type { Slide } from '~/lib/types';
import { commitQueryOptions } from '~/server/projects.queries';

import { AddFromCode } from './AddFromCode';
import { DraggableList } from './DraggableList';
import { useEditorReadOnly } from './editor/editorReadOnly';
import { SlideItem, slideRowLabel } from './SlideItem';

/**
 * The slide rail (prototype `VK.slideRail`): its head with the slide count, slide undo and redo
 * (separate from the canvas's), *Add from Code* and *Add slide*; then the slides, which select
 * with Shift or ⌘ and drag together. Each thumbnail draws the open slide live, a slide opened
 * earlier as it was left, and others from the saved copy.
 */
export function SlideList() {
    const readOnly = useEditorReadOnly();
    const slides = useEditorStore((s) => s.slides);
    const activeSlideId = useEditorStore((s) => s.activeSlideId);
    const selectedSlides = useEditorStore((s) => s.selectedSlides);
    const reorderSlides = useEditorStore((s) => s.reorderSlides);
    const toggleSlideSelection = useEditorStore((s) => s.toggleSlideSelection);
    const switchSlide = useEditorStore((s) => s.switchSlide);
    const addSlide = useEditorStore((s) => s.addSlide);
    const projectId = useEditorStore((s) => s.projectId);
    const navigate = useNavigate();
    const sortedSlides = [...slides].sort((a, b) => a.order - b.order);
    const stageLayout = useEditorStore((s) => s.stageLayout);
    const commitId = useEditorStore((s) => s.commitId);
    const loading = useEditorStore((s) => s.loading);
    const liveLayers = useDeferredValue(useEditorStore((s) => s.layers));
    const live = useMemo(() => Array.from(liveLayers.values()), [liveLayers]);
    const stills = useSlideStills((s) => s.bySlide);
    const keep = useSlideStills((s) => s.keep);
    const { data: commit } = useQuery({
        ...commitQueryOptions(commitId ?? ''),
        enabled: !!commitId,
        staleTime: Infinity
    });
    const saved = useMemo(
        () =>
            new Map(
                (commit?.content?.slides ?? []).map((slide) => [
                    slide.id,
                    slide.layers as readonly unknown[]
                ])
            ),
        [commit]
    );
    useEffect(() => {
        if (!loading && commitId && activeSlideId) keep(commitId + '/' + activeSlideId, live);
    }, [activeSlideId, commitId, keep, live, loading]);
    const layersOf = (slide: Slide) =>
        slide.id === activeSlideId && !loading
            ? live
            : (stills[commitId + '/' + slide.id] ?? saved.get(slide.id));
    const many = selectedSlides.length > 1;
    const placeOf = (slide: Slide) => sortedSlides.indexOf(slide) + 1;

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

    const history = (direction: 'undo' | 'redo') =>
        EditorEngine.getInstance().transformHistory(direction, 'slides');

    return (
        <TooltipProvider>
            <nav aria-label="Slides" className="flex h-full flex-col overflow-hidden">
                <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line pr-2 pl-4">
                    <h2 className="flex-1 font-semibold">
                        Slides <span className="font-normal text-text-2">{slides.length}</span>
                    </h2>
                    {readOnly ? null : (
                        <>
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
                                <AddFromCode
                                    key={activeSlideId}
                                    project={projectId}
                                    id={activeSlideId}
                                />
                            )}
                        </>
                    )}
                </div>
                <div
                    data-rail-scroll
                    className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2"
                >
                    <DraggableList
                        items={sortedSlides}
                        selectedIds={selectedSlides}
                        onReorder={reorderSlides}
                        onSelect={handleSelect}
                        itemLabel={(slide) =>
                            slideRowLabel(
                                slide,
                                placeOf(slide),
                                many && selectedSlides.includes(slide.id)
                            )
                        }
                        isItemDisabled={readOnly ? () => true : undefined}
                        itemRenderer={(slide, { isSelected }) => (
                            <SlideItem
                                slide={slide}
                                n={placeOf(slide)}
                                isSelected={isSelected}
                                isActive={activeSlideId === slide.id}
                                picked={many && isSelected}
                                layout={stageLayout}
                                layers={layersOf(slide)}
                                editable={!readOnly}
                            />
                        )}
                        overlayRenderer={(slide) => (
                            <SlideItem
                                slide={slide}
                                n={placeOf(slide)}
                                isSelected={selectedSlides.includes(slide.id)}
                                isActive={activeSlideId === slide.id}
                                layout={stageLayout}
                                layers={layersOf(slide)}
                            />
                        )}
                        multiDragLabel={(count) => (
                            <div className="rounded-ctl border border-line bg-raised p-2 shadow-pop">
                                {count} slides
                            </div>
                        )}
                    />
                    {readOnly ? null : (
                        <Button
                            variant="ghost"
                            className="justify-start text-text-2"
                            onClick={() => addSlide()}
                        >
                            <PlusIcon /> Add slide
                        </Button>
                    )}
                </div>
            </nav>
        </TooltipProvider>
    );
}
