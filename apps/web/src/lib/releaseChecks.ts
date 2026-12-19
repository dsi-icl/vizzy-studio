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
/**
 * What Publish… does with a saved version. Programs or an existing pin open the release review;
 * otherwise the version's branch tree decides, and an unread tree fails closed: an application
 * project's screens run from pinned code even when no slide names a program.
 */
export type PublishStep = 'review' | 'publish' | 'checking' | 'unchecked';
export function publishStep(
    version: { pinnedBuild?: string; content: StageContent },
    code: { status: 'pending' | 'error' | 'success'; commit?: string | null }
): PublishStep {
    if (version.pinnedBuild || requiresPrograms(version.content)) return 'review';
    if (code.status === 'error') return 'unchecked';
    if (code.status === 'pending') return 'checking';
    return code.commit ? 'review' : 'publish';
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

/** A sealed revision with no server code: its slides are the whole release. */
export const CANVAS_SEAL = 'canvas';

/**
 * What is wrong with a published revision, from its seal (`undefined` when the revision is gone,
 * `canvas` for slides only, else the code artifact it was paired with) and its code release pin.
 */
export function revisionProblem(
    seal: string | null | undefined,
    pin: { artifact: string } | undefined
): string | null {
    if (seal === undefined) return 'Presentation revision unavailable';
    if (!seal || seal === CANVAS_SEAL) return null;
    if (!pin) return 'Missing code release';
    return seal !== pin.artifact ? 'Build differs from sealed revision' : null;
}
