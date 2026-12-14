import {
    ArrowBendUpLeftIcon,
    ArrowBendUpRightIcon,
    CaretDownIcon,
    PlusIcon,
    SlideshowIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';

import { BackgroundPicker } from './BackgroundPicker';
import { DraggableList } from './DraggableList';
import { SlideItem } from './SlideItem';

interface SlideListProps {
    titleBarSize?: number;
    collapsed?: boolean;
    onCollapse?: () => void;
    onExpand?: () => void;
}

export function SlideList({ collapsed, onCollapse, onExpand, titleBarSize = 48 }: SlideListProps) {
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
                    replace: true
                });
            }
        }
    };

    const toggleCollapse = () => {
        if (collapsed) onExpand?.();
        else onCollapse?.();
    };

    return (
        <div className="flex h-full flex-col overflow-hidden">
            <div
                className="flex shrink-0 cursor-pointer items-center justify-between border-b border-border bg-muted/50 px-4"
                style={{ height: titleBarSize }}
            >
                <h2 className="flex flex-1">
                    <button
                        type="button"
                        aria-expanded={!collapsed}
                        onClick={toggleCollapse}
                        className="flex flex-1 items-center gap-2 text-sm font-semibold"
                        style={{ height: titleBarSize }}
                    >
                        <SlideshowIcon size={18} weight="bold" /> Slides
                    </button>
                </h2>
                <div className="flex items-center gap-2">
                    {(['undo', 'redo'] as const).map((direction) => {
                        const Icon =
                            direction === 'undo' ? ArrowBendUpLeftIcon : ArrowBendUpRightIcon;
                        const label =
                            direction === 'undo' ? 'Undo slide change' : 'Redo slide change';
                        return (
                            <Button
                                key={direction}
                                title={label}
                                aria-label={label}
                                variant="ghost"
                                size="sm"
                                className="h-7 px-1"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    EditorEngine.getInstance().transformHistory(
                                        direction,
                                        'slides'
                                    );
                                }}
                            >
                                <Icon size={14} />
                            </Button>
                        );
                    })}
                    <Button
                        aria-label="Add slide"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={(e) => {
                            e.stopPropagation();
                            addSlide();
                        }}
                    >
                        <PlusIcon size={14} weight="bold" />
                    </Button>
                    <button
                        type="button"
                        aria-label="Toggle slides"
                        aria-expanded={!collapsed}
                        onClick={toggleCollapse}
                    >
                        <CaretDownIcon
                            size={14}
                            weight="bold"
                            className={`text-muted-foreground transition-transform ${collapsed ? '' : 'rotate-180'}`}
                        />
                    </button>
                </div>
            </div>

            {!collapsed && (
                <div className="flex-1 space-y-1 overflow-y-auto p-2">
                    {projectId && activeSlideId && (
                        <BackgroundPicker
                            key={activeSlideId}
                            project={projectId}
                            id={activeSlideId}
                        />
                    )}
                    <DraggableList
                        items={sortedSlides}
                        selectedIds={selectedSlides}
                        onReorder={reorderSlides}
                        onSelect={handleSelect}
                        itemRenderer={(slide, { isSelected }) => (
                            <SlideItem
                                slide={slide}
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
                            <div className="rounded-md bg-primary p-2 text-primary-foreground shadow-lg">
                                {count} slides
                            </div>
                        )}
                    />
                </div>
            )}
        </div>
    );
}
