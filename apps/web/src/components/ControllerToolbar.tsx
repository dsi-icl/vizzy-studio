import {
    EraserIcon,
    PauseIcon,
    PencilSimpleIcon,
    PlayIcon,
    SkipBackIcon
} from '@phosphor-icons/react';
import { TipButton } from '@repo/ui/components/tip-button';
import { TooltipProvider } from '@repo/ui/components/tooltip';
import { useState } from 'react';

import { EraserTool } from '~/components/EraserTool';
import { StrokeTool } from '~/components/StrokeTool';

interface ControllerToolbarProps {
    /** Over the wall view on a desk; on a phone or tablet, a row under it so nothing is covered. */
    floating: boolean;
    isDrawing: boolean;
    isErasing: boolean;
    canDraw: boolean;
    onToggleDrawing: () => void;
    onToggleErasing: () => void;
    eraserWidth: number;
    setEraserWidth: (width: number) => void;
    strokeColor: string;
    setStrokeColor: (color: string) => void;
    strokeWidth: number;
    setStrokeWidth: (width: number) => void;
    strokeDash: number[];
    setStrokeDash: (dash: number[]) => void;
    hasVideoLayers: boolean;
    onVideoCommand: (cmd: 'play' | 'pause' | 'rewind') => void;
}

const cluster =
    'pointer-events-auto flex items-center gap-1 rounded-box border border-line bg-raised/90 p-1 shadow-pop backdrop-blur-sm';
const tool = 'size-touch rounded-ctl [&_svg]:size-5 aria-pressed:bg-press aria-pressed:text-text';

/**
 * The standard controller's tools (decision 52), over or under the wall view: the pen with its
 * colour, width and dash, the eraser with its size, and the video group when the slide has video.
 * 48 px targets (decision 53).
 */
export function ControllerToolbar({
    floating,
    isDrawing,
    isErasing,
    canDraw,
    onToggleDrawing,
    onToggleErasing,
    eraserWidth,
    setEraserWidth,
    strokeColor,
    setStrokeColor,
    strokeWidth,
    setStrokeWidth,
    strokeDash,
    setStrokeDash,
    hasVideoLayers,
    onVideoCommand
}: ControllerToolbarProps) {
    const [isPlaying, setIsPlaying] = useState(false);

    return (
        <TooltipProvider>
            <div
                id="toolbar"
                className={
                    floating
                        ? 'pointer-events-none absolute top-3 right-3 z-40 flex flex-wrap items-start justify-end gap-2'
                        : 'pointer-events-none flex shrink-0 flex-wrap items-start justify-center gap-2 p-2'
                }
            >
                <div className={cluster}>
                    <TipButton
                        tip={canDraw ? 'Pen' : 'Pen, once a slide is showing'}
                        tipSide="bottom"
                        aria-label="Pen"
                        aria-pressed={isDrawing}
                        onClick={onToggleDrawing}
                        variant="ghost"
                        className={tool}
                        disabled={!canDraw}
                    >
                        <PencilSimpleIcon />
                    </TipButton>
                    <TipButton
                        tip={canDraw ? 'Eraser' : 'Eraser, once a slide is showing'}
                        tipSide="bottom"
                        aria-label="Eraser"
                        aria-pressed={isErasing}
                        onClick={onToggleErasing}
                        variant="ghost"
                        className={tool}
                        disabled={!canDraw}
                    >
                        <EraserIcon />
                    </TipButton>
                    {isErasing ? (
                        <div className="px-2">
                            <EraserTool
                                eraserWidth={eraserWidth}
                                setEraserWidth={setEraserWidth}
                                showIcon={false}
                            />
                        </div>
                    ) : (
                        <div className={isDrawing ? undefined : 'pointer-events-none opacity-45'}>
                            <StrokeTool
                                strokeColor={strokeColor}
                                setStrokeColor={setStrokeColor}
                                strokeWidth={strokeWidth}
                                setStrokeWidth={setStrokeWidth}
                                strokeDash={strokeDash}
                                setStrokeDash={setStrokeDash}
                            />
                        </div>
                    )}
                </div>
                {hasVideoLayers ? (
                    <div className={cluster}>
                        <TipButton
                            tip="Rewind all videos"
                            tipSide="bottom"
                            variant="ghost"
                            className={tool}
                            onClick={() => {
                                onVideoCommand('rewind');
                                setIsPlaying(false);
                            }}
                        >
                            <SkipBackIcon />
                        </TipButton>
                        {isPlaying ? (
                            <TipButton
                                tip="Pause all videos"
                                tipSide="bottom"
                                variant="ghost"
                                className={tool}
                                onClick={() => {
                                    onVideoCommand('pause');
                                    setIsPlaying(false);
                                }}
                            >
                                <PauseIcon />
                            </TipButton>
                        ) : (
                            <TipButton
                                tip="Play all videos"
                                tipSide="bottom"
                                variant="ghost"
                                className={tool}
                                onClick={() => {
                                    onVideoCommand('play');
                                    setIsPlaying(true);
                                }}
                            >
                                <PlayIcon />
                            </TipButton>
                        )}
                    </div>
                ) : null}
            </div>
        </TooltipProvider>
    );
}
