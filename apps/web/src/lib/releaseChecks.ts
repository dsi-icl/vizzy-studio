import { valuesFor, type Definitions } from './programParameters';
import { screenProgramOf, type ScreenProgram, type SlideProgram } from './types';
export type StageContent = {
    slides: Array<{
        id: string;
        name: string;
        program?: SlideProgram;
        layers: Array<Record<string, unknown>>;
    }>;
};
export type ProgramInfo = { kind: string; name: string; parameters?: Definitions };
export function requiresPrograms(content: StageContent) {
    return content.slides.some(
        (s) =>
            screenProgramOf(s.program) ||
            s.layers.some(
                (l) => l.type === 'web' && typeof l.url === 'string' && l.url.startsWith('vizzy:')
            )
    );
}
export function checkPrograms(content: StageContent, entries: ProgramInfo[]) {
    const available = new Map(entries.map((e) => [e.kind + '/' + e.name, e]));
    const errors: string[] = [];
    for (const slide of content.slides) {
        const program = screenProgramOf(slide.program);
        if (program) {
            const entry = available.get('slide/' + program.name);
            if (!entry) errors.push(slide.name + ' needs slide/' + program.name);
            else
                try {
                    valuesFor(entry.parameters ?? {}, program.parameters);
                } catch (error) {
                    errors.push(slide.name + ' — ' + (error as Error).message);
                }
        }
        for (const layer of slide.layers) {
            if (
                layer.type !== 'web' ||
                typeof layer.url !== 'string' ||
                !layer.url.startsWith('vizzy:')
            )
                continue;
            const target = layer.url.slice(6);
            const entry = available.get(target);
            if (!entry || !['slide', 'element'].includes(entry.kind))
                errors.push(slide.name + ' needs ' + target);
            else if (entry.kind === 'element') {
                try {
                    valuesFor(
                        entry.parameters ?? {},
                        layer.programValues as ScreenProgram['parameters']
                    );
                } catch (error) {
                    errors.push(slide.name + ' · ' + target + ' — ' + (error as Error).message);
                }
            }
        }
    }
    if (errors.length) throw Error(errors.join(' · '));
}
