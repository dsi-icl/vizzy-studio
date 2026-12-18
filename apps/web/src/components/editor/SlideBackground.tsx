import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectSeparator,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { Slider } from '@repo/ui/components/slider';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
    NewScreenFile,
    ScreenProgramFields,
    screenUsage,
    useScreenCatalog
} from '~/components/ScreenPrograms';
import { BUILT_IN_LABELS, builtInBackground } from '~/lib/builtInBackgrounds';
import { useEditorStore } from '~/lib/editorStore';
import { valuesFor } from '~/lib/programParameters';
import type { BuiltInBackground, BuiltInStyle, ScreenProgram, Slide } from '~/lib/types';

import { ColourRow, Row } from './AppearanceFields';
import { NumberInput } from './NumberInput';

const CREATE = 'create';
/** Settings that change continuously (a colour drag, typing) reach the slide this often. */
const COMMIT_WAIT = 250;

const valueOf = (background: Slide['program']) =>
    !background
        ? 'none'
        : background.kind === 'builtin'
          ? 'builtin:' + background.style
          : 'program:' + background.name;

/**
 * The slide's one background (decision 88), chosen from one picker: nothing or a solid colour, a
 * built-in pattern shipped with Vizzy, or a screen program from this project. Picking another
 * replaces it. The settings of whichever is chosen sit below the field.
 */
export function SlideBackground({ projectId, slide }: { projectId: string; slide: Slide }) {
    const { catalog, error, busy, create, branch } = useScreenCatalog(projectId);
    // A change not yet sent to the slide; otherwise the slide's own (another editor's, or undo).
    const [local, setLocal] = useState<{ value: Slide['program'] }>();
    const draft = local ? local.value : slide.program;
    const [problem, setProblem] = useState('');
    const [creating, setCreating] = useState(false);
    const pending = useRef<{ timer: ReturnType<typeof setTimeout>; next: Slide['program'] }>(
        undefined
    );

    const flush = useCallback(() => {
        if (!pending.current) return;
        clearTimeout(pending.current.timer);
        useEditorStore.getState().setBackground(slide.id, pending.current.next);
        pending.current = undefined;
        setLocal(undefined);
    }, [slide.id]);
    useEffect(() => flush, [flush]);

    const commit = (next: Slide['program'], wait = 0) => {
        setLocal({ value: next });
        setProblem('');
        if (pending.current) clearTimeout(pending.current.timer);
        pending.current = { next, timer: setTimeout(flush, wait) };
        if (!wait) flush();
    };

    const entries = catalog?.entries ?? [];
    const entry = draft?.kind === 'slide' ? entries.find((e) => e.name === draft.name) : undefined;

    const pick = (value: string) => {
        if (value === CREATE) return setCreating(true);
        if (value === valueOf(draft)) return;
        if (value === 'none') return commit(undefined);
        if (value.startsWith('builtin:')) {
            const style = value.slice(8) as BuiltInStyle;
            return commit(builtInBackground(style, draft?.kind === 'builtin' ? draft : undefined));
        }
        commit({ kind: 'slide', name: value.slice(8) });
    };

    const changeProgram = (next: ScreenProgram) => {
        if (entry)
            try {
                valuesFor(entry.fields, next.parameters);
            } catch (e) {
                setLocal({ value: next });
                setProblem((e as Error).message);
                return;
            }
        commit(next, COMMIT_WAIT);
    };

    const missing = draft?.kind === 'slide' && catalog && !entry;
    const items = [
        { value: 'none', label: 'None' },
        { value: 'builtin:solid', label: 'Solid colour' },
        ...(['waves', 'particle', 'i-pattern'] as const).map((style) => ({
            value: 'builtin:' + style,
            label: BUILT_IN_LABELS[style]
        })),
        ...entries.map((e) => ({ value: 'program:' + e.name, label: e.name })),
        ...(draft?.kind === 'slide' && !entry
            ? [{ value: 'program:' + draft.name, label: draft.name }]
            : [])
    ];

    return (
        <section
            aria-labelledby="slide-bg"
            className="flex flex-col gap-2 border-t border-line pt-4"
        >
            <h3 id="slide-bg" className="font-semibold">
                Background
            </h3>
            <Select items={items} value={valueOf(draft)} onValueChange={(v) => pick(String(v))}>
                <SelectTrigger aria-label="Slide background" className="w-full">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                    <SelectGroup>
                        <SelectLabel>Plain</SelectLabel>
                        <SelectItem value="none">None</SelectItem>
                        <SelectItem value="builtin:solid">Solid colour</SelectItem>
                    </SelectGroup>
                    <SelectSeparator />
                    <SelectGroup>
                        <SelectLabel>Built-in</SelectLabel>
                        {(['waves', 'particle', 'i-pattern'] as const).map((style) => (
                            <SelectItem key={style} value={'builtin:' + style}>
                                {BUILT_IN_LABELS[style]}
                            </SelectItem>
                        ))}
                    </SelectGroup>
                    <SelectSeparator />
                    <SelectGroup>
                        <SelectLabel>From this project</SelectLabel>
                        {!catalog && (
                            <SelectItem value="loading" disabled>
                                {error ? 'Source unavailable' : 'Loading screen files…'}
                            </SelectItem>
                        )}
                        {entries.map((e) => (
                            <SelectItem key={e.path} value={'program:' + e.name}>
                                <span className="font-mono">{e.name}</span>
                            </SelectItem>
                        ))}
                        {missing && (
                            <SelectItem value={'program:' + draft.name}>
                                <span className="font-mono">{draft.name}</span> (missing)
                            </SelectItem>
                        )}
                        <SelectItem value={CREATE} disabled={!catalog}>
                            Create a new screen file…
                        </SelectItem>
                    </SelectGroup>
                </SelectContent>
            </Select>
            {creating && (
                <NewScreenFile
                    disabled={busy || !catalog}
                    onCancel={() => setCreating(false)}
                    onCreate={async (name) => {
                        try {
                            await create(name);
                            setCreating(false);
                            commit({ kind: 'slide', name });
                        } catch (e) {
                            setProblem((e as Error).message);
                        }
                    }}
                />
            )}
            <div role="group" aria-label="Background settings" className="flex flex-col gap-2">
                {!draft && (
                    <p className="text-text-2">
                        Nothing behind the layers. A built-in pattern or a screen program from this
                        project can run here; the editor shows it as a still.
                    </p>
                )}
                {draft?.kind === 'builtin' && (
                    <BuiltInFields
                        value={draft}
                        onChange={(next, wait) => commit(next, wait ? COMMIT_WAIT : 0)}
                    />
                )}
                {draft?.kind === 'slide' && entry && !entry.error && (
                    <ScreenProgramFields
                        project={projectId}
                        branch={branch}
                        entry={entry}
                        value={draft}
                        used={screenUsage(catalog, entry.name)}
                        onChange={changeProgram}
                    />
                )}
                {missing && (
                    <p className="text-text-2">
                        This project has no screen file named {draft.name}. Choose another or create
                        it.
                    </p>
                )}
            </div>
            {(problem || entry?.error || (error && !catalog)) && (
                <p role="alert" className="text-err">
                    {problem || entry?.error || error}
                </p>
            )}
        </section>
    );
}

function BuiltInFields({
    value,
    onChange
}: {
    value: BuiltInBackground;
    /** `continuous` while the value is still being dragged or typed. */
    onChange: (next: BuiltInBackground, continuous?: boolean) => void;
}) {
    const set = <K extends keyof BuiltInBackground>(
        key: K,
        next: BuiltInBackground[K],
        continuous = true
    ) => onChange({ ...value, [key]: next }, continuous);
    return (
        <>
            <ColourRow
                label="Background"
                value={value.backgroundColor}
                onChange={(v) => set('backgroundColor', v)}
            />
            {value.style !== 'solid' && (
                <>
                    <ColourRow
                        label="Atmosphere"
                        value={value.atmosphereColor}
                        onChange={(v) => set('atmosphereColor', v)}
                    />
                    <ColourRow
                        label="Motif 1"
                        value={value.motifColor1}
                        onChange={(v) => set('motifColor1', v)}
                    />
                    <ColourRow
                        label="Motif 2"
                        value={value.motifColor2}
                        onChange={(v) => set('motifColor2', v)}
                    />
                    <Row label="Seed">
                        <NumberInput
                            label="Seed"
                            value={value.noiseSeed}
                            min={0}
                            max={9999}
                            onChange={(v) => set('noiseSeed', Math.round(v))}
                            className="w-24"
                        />
                    </Row>
                    <Row label="Speed">
                        <Slider
                            aria-label="Speed"
                            className="flex-1"
                            value={[value.speedFactor]}
                            min={0}
                            max={20}
                            step={0.1}
                            onValueChange={(v) =>
                                set('speedFactor', Array.isArray(v) ? (v[0] ?? 1) : v)
                            }
                        />
                        <span className="w-10 text-right text-text-2 tabular-nums">
                            {value.speedFactor.toFixed(1)}×
                        </span>
                    </Row>
                </>
            )}
        </>
    );
}
