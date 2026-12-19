import { useQuery } from '@tanstack/react-query';

import { DisplayChoice, type DisplayChoiceProps } from '~/components/DisplayChoice';
import { wallLayoutTemplatesQueryOptions } from '~/server/projects.queries';

export type { WallLayoutPreset } from '~/components/DisplayChoice';

/** A choice of one of the facility's displays, as the server lists them. */
export function WallPresetPicker(props: Omit<DisplayChoiceProps, 'presets'>) {
    const { data, isLoading } = useQuery(wallLayoutTemplatesQueryOptions());
    return <DisplayChoice presets={isLoading ? undefined : (data ?? [])} {...props} />;
}
