import { EraserIcon, PencilSimpleIcon } from '@phosphor-icons/react';
import { useShallow } from 'zustand/react/shallow';

import { useEditorStore } from '~/lib/editorStore';

import { EraserTool } from '../EraserTool';
import { DashRow, ColourRow, WidthRow } from './AppearanceFields';

/**
 * The options bar of the Draw and Eraser tools (prototype S05/drawing): it floats over the top of
 * the canvas while the tool is on, so the pen's colour, width and dash, or the eraser's size, are
 * set where the drawing happens.
 */
export function EditorToolOptions() {
    const s = useEditorStore(
        useShallow((s) => ({
            isDrawing: s.isDrawing,
            isErasing: s.isErasing,
            strokeColor: s.strokeColor,
            setStrokeColor: s.setStrokeColor,
            strokeWidth: s.strokeWidth,
            setStrokeWidth: s.setStrokeWidth,
            strokeDash: s.strokeDash,
            setStrokeDash: s.setStrokeDash,
            eraserWidth: s.eraserWidth,
            setEraserWidth: s.setEraserWidth
        }))
    );
    if (!s.isDrawing && !s.isErasing) return null;
    return (
        <div
            role="toolbar"
            aria-label={s.isDrawing ? 'Draw options' : 'Eraser options'}
            className="absolute top-3 left-1/2 z-20 flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center gap-x-4 gap-y-1 rounded-box border border-line bg-raised px-3 py-1 shadow-pop"
        >
            {s.isDrawing ? (
                <>
                    <span className="flex items-center gap-1.5 font-medium">
                        <PencilSimpleIcon className="size-4" /> Draw
                    </span>
                    <Compact>
                        <ColourRow
                            label="Colour"
                            value={s.strokeColor}
                            onChange={s.setStrokeColor}
                        />
                    </Compact>
                    <Compact>
                        <WidthRow value={s.strokeWidth} onChange={s.setStrokeWidth} />
                    </Compact>
                    <Compact>
                        <DashRow value={s.strokeDash} onChange={s.setStrokeDash} />
                    </Compact>
                    <span className="text-text-2 max-xl:hidden">Esc to stop</span>
                </>
            ) : (
                <>
                    <span className="flex items-center gap-1.5 font-medium">
                        <EraserIcon className="size-4" /> Eraser
                    </span>
                    <EraserTool
                        eraserWidth={s.eraserWidth}
                        setEraserWidth={s.setEraserWidth}
                        showIcon={false}
                    />
                </>
            )}
        </div>
    );
}

/** Inspector rows sit label-beside-control; in the bar the label column shrinks to its text. */
function Compact({ children }: { children: React.ReactNode }) {
    return <div className="[&>div]:grid-cols-[auto_1fr] [&>div]:gap-2">{children}</div>;
}
