import { Popover, PopoverContent, PopoverTrigger } from '@repo/ui/components/popover';
import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import { Slider } from '@repo/ui/components/slider';
import { TipButton } from '@repo/ui/components/tip-button';

import { ColorPicker } from './ColourPicker';

function getPolylinePreview({
    strokeColor,
    strokeWidth,
    strokeDash
}: {
    strokeColor: string;
    strokeWidth: number;
    strokeDash: number[];
}) {
    return (
        <svg
            width="100"
            height="20"
            viewBox="-5 0 110 20"
            xmlns="http://www.w3.org/2000/svg"
            className="w-auto!"
        >
            <polyline
                points="0,10 5,12.7 10,14 15,13.1 20,10.6 25,7.7 30,6.1 35,6.6 40,8.9 45,11.7 50,13.7 55,13.7 60,11.6 65,8.8 70,6.5 75,6.1 80,7.8 85,10.6 90,13.1 95,13.9 100,12.6"
                fill="none"
                stroke={strokeColor}
                strokeWidth={strokeWidth / 7}
                strokeDasharray={strokeDash.map((d) => d / 7).join(' ')}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

interface StrokeToolProps {
    strokeColor: string;
    setStrokeColor: (color: string) => void;
    strokeWidth: number;
    setStrokeWidth: (width: number) => void;
    strokeDash: number[];
    setStrokeDash: (dash: number[]) => void;
}

export function StrokeTool({
    strokeColor,
    setStrokeColor,
    strokeWidth,
    setStrokeWidth,
    strokeDash,
    setStrokeDash
}: StrokeToolProps) {
    return (
        <Popover>
            {/* One button, named once: no wrapper that is a second, unnamed button. */}
            <PopoverTrigger
                render={
                    <TipButton
                        tip="Line style"
                        aria-label="Line style"
                        variant="outline"
                        size="sm"
                    />
                }
            >
                {getPolylinePreview({
                    strokeColor,
                    strokeWidth,
                    strokeDash
                })}
            </PopoverTrigger>
            <PopoverContent className="w-120 p-3" side="bottom" align="start">
                <div className="flex gap-10">
                    <ColorPicker value={strokeColor} onChange={setStrokeColor} />
                    <div className="flex flex-col gap-4 p-3">
                        <div className="space-y-2">
                            <h4 className="leading-none font-medium">Stroke Width</h4>
                            <Slider
                                value={[strokeWidth]}
                                onValueChange={(v) => setStrokeWidth(Array.isArray(v) ? v[0] : v)}
                                min={5}
                                max={50}
                                step={5}
                            />
                        </div>
                        <SegmentedControl
                            aria-label="Line style"
                            orientation="vertical"
                            value={[JSON.stringify(strokeDash)]}
                            onValueChange={(value) => {
                                const selected = value[0];
                                if (!selected) return;
                                setStrokeDash(JSON.parse(selected));
                            }}
                            className="flex-wrap"
                        >
                            <SegmentedControlItem value="[]">
                                {getPolylinePreview({
                                    strokeColor,
                                    strokeWidth,
                                    strokeDash: []
                                })}
                            </SegmentedControlItem>
                            <SegmentedControlItem value="[10,100]">
                                {getPolylinePreview({
                                    strokeColor,
                                    strokeWidth,
                                    strokeDash: [10, 100]
                                })}
                            </SegmentedControlItem>
                            <SegmentedControlItem value="[100,100]">
                                {getPolylinePreview({
                                    strokeColor,
                                    strokeWidth,
                                    strokeDash: [100, 100]
                                })}
                            </SegmentedControlItem>
                            <SegmentedControlItem value="[100,100,10,100]">
                                {getPolylinePreview({
                                    strokeColor,
                                    strokeWidth,
                                    strokeDash: [100, 100, 10, 100]
                                })}
                            </SegmentedControlItem>
                        </SegmentedControl>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
}
