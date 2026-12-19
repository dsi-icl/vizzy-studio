import { stageLayoutKey, type StageLayout } from '@repo/db/schema';
import { Label } from '@repo/ui/components/label';

export interface WallLayoutPreset {
    wallId: string;
    name: string;
    layout: StageLayout;
}

const SELECT_CLASS =
    'h-8 w-full rounded-md border border-line-2 bg-line-2/30 px-2 text-sm disabled:opacity-50';

function describeLayout(layout: StageLayout): string {
    return `${layout.columns}×${layout.rows} · ${layout.screenWidth}×${layout.screenHeight}px`;
}

export interface DisplayChoiceProps {
    /** The facility's displays; undefined while they load. */
    presets: readonly WallLayoutPreset[] | undefined;
    value: StageLayout | null;
    onChange: (layout: StageLayout | null, preset: WallLayoutPreset | null) => void;
    takenLayoutKeys?: ReadonlySet<string>;
    label?: string;
    idPrefix?: string;
    className?: string;
    disabled?: boolean;
    /** Marks the choice as missing, described by the element with this id. */
    invalid?: string;
}

/**
 * One of the facility's displays (decision 104). There is no size of one's own: administrators
 * make other sizes by adding a display in Operations.
 */
export function DisplayChoice({
    presets,
    value,
    onChange,
    takenLayoutKeys,
    label = 'Wall',
    idPrefix = 'wall-preset',
    className,
    disabled = false,
    invalid
}: DisplayChoiceProps) {
    const isLoading = presets === undefined;
    const matchedPreset = value
        ? presets?.find((preset) => stageLayoutKey(preset.layout) === stageLayoutKey(value))
        : undefined;
    const selectValue = matchedPreset?.wallId ?? '';

    const handleSelect = (next: string) => {
        const preset = presets?.find(({ wallId }) => wallId === next);
        onChange(preset ? preset.layout : null, preset ?? null);
    };

    if (presets?.length === 0) {
        return (
            <div className={className}>
                <Label>{label}</Label>
                <p className="mt-1 text-xs text-text-2">
                    No displays are set up yet. An administrator can add one in Operations.
                </p>
            </div>
        );
    }

    return (
        <div className={className}>
            <div className="space-y-1">
                <Label htmlFor={`${idPrefix}-select`}>{label}</Label>
                <select
                    id={`${idPrefix}-select`}
                    className={SELECT_CLASS}
                    value={selectValue}
                    aria-invalid={!!invalid}
                    aria-describedby={invalid}
                    disabled={isLoading || disabled}
                    onChange={(event) => handleSelect(event.target.value)}
                >
                    {selectValue === '' && (
                        <option value="">{isLoading ? 'Loading walls…' : 'Select a wall…'}</option>
                    )}
                    {presets?.map((preset) => {
                        const taken = takenLayoutKeys?.has(stageLayoutKey(preset.layout)) ?? false;
                        return (
                            <option key={preset.wallId} value={preset.wallId} disabled={taken}>
                                {preset.name} ({describeLayout(preset.layout)})
                                {taken ? ' — stage exists' : ''}
                            </option>
                        );
                    })}
                </select>
            </div>
        </div>
    );
}
