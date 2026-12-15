import type { ProjectStage } from '@repo/db/documents';
import { Button } from '@repo/ui/components/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@repo/ui/components/dialog';
import { useState, useRef, useEffect } from 'react';

import { toCssFilterString } from '~/lib/layerFilters';
import { type ProgramInfo, type StageContent } from '~/lib/releaseChecks';
import { navigateSlide, type Placement } from '~/lib/slideNavigation';
import { TEXT_BASE_STYLE } from '~/lib/textRenderConfig';
import { LayerSchema, getLinePaths } from '~/lib/types';
import { workspace, type Tree } from '~/lib/workspaceClient';
import { $publishCommit } from '~/server/projects.fns';

import { MapWrapper } from './MapWrapper';
import { WallBackgroundCanvas } from './WallBackgroundCanvas';
import { WorkspaceFrame } from './WorkspaceFrame';

type Plan = {
    version: number;
    commit: string;
    contentRevision: number;
    content: StageContent;
    pinned: boolean;
    mutable: boolean;
    source: string;
    artifact: string;
    programs: (ProgramInfo & { path?: string; dependencies?: string[]; uses: string[] })[];
    impact?: {
        primary: boolean;
        walls: number;
        paused: string[];
        incompatible: string[];
        stopped: string[];
    };
    published: string | null;
    comparison?: {
        artifact: string | null;
        source: string | null;
        changes: { action: string; label: string; from: string | null }[];
    };
    media?: { path: string; name: string; id: string; version: string }[];
    schedules: Record<string, number>;
    services?: import('~/lib/workspace').Settings['services'];
    boundTasks?: string[];
};
function ComposedPreview({
    plan,
    project,
    stage,
    select
}: {
    select: (id: string) => void;
    plan: Plan;
    project: string;
    stage: ProjectStage;
}) {
    const slides = plan.content.slides;
    const [placement, setPlacement] = useState<Placement>();
    const ref = useRef<HTMLDivElement>(null);
    const [scale, setScale] = useState(0);
    const layout = stage.layout;
    const [panel, setPanel] = useState(-1);
    const overview = panel < 0;
    const col = overview ? 0 : panel % layout.columns,
        row = overview ? 0 : Math.floor(panel / layout.columns);
    const width = (overview ? layout.columns : 1) * layout.screenWidth,
        height = (overview ? layout.rows : 1) * layout.screenHeight;
    const ratio = overview ? Math.min(1, 1920 / width, 1080 / height) : 1;
    const surface = {
        width: width * ratio,
        height: height * ratio,
        transform: 'scale(' + 1 / ratio + ')',
        transformOrigin: 'top left'
    };

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const observer = new ResizeObserver(() =>
            setScale(Math.min(el.clientWidth / width, el.clientHeight / height))
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [width, height]);
    function jump(id: string) {
        const target = slides.find((s) => s.id === id);
        if (!target) return;
        select(id);
        setPlacement((last) =>
            navigateSlide(last, {
                slideId: id,
                commitId: plan.commit,
                program: target.program,
                navigation: {
                    launchId: plan.artifact,
                    sequence: (last?.event.sequence ?? 0) + 1,
                    effectiveAt: Date.now()
                }
            })
        );
    }
    useEffect(() => {
        if (slides.length) jump(slides[0].id);
    }, [plan.commit]);
    const slide = slides.find((s) => s.id === placement?.event.current.id);
    const context = {
        layout: overview
            ? {
                  columns: 1,
                  rows: 1,
                  screenWidth: Math.round(width * ratio),
                  screenHeight: Math.round(height * ratio)
              }
            : layout,
        row,
        col
    };
    const props = { project, preview: plan.artifact, context, slide: placement?.event };
    const has = (kind: string) =>
        plan.programs.some((p) => p.kind === kind && p.name === 'Project');
    return (
        <>
            <div className="flex flex-wrap gap-1">
                <select
                    aria-label="Review screen"
                    className="rounded border bg-background px-2 text-xs"
                    value={panel}
                    onChange={(e) => setPanel(Number(e.target.value))}
                >
                    <option value={-1}>Wall overview · scaled</option>
                    {Array.from({ length: layout.columns * layout.rows }, (_, i) => (
                        <option value={i} key={i}>
                            Column {(i % layout.columns) + 1} · Row{' '}
                            {Math.floor(i / layout.columns) + 1}
                        </option>
                    ))}
                </select>
                {slides.map((s, index) => (
                    <Button
                        key={s.id}
                        size="xs"
                        variant={slide === s ? 'default' : 'outline'}
                        onClick={() => jump(s.id)}
                    >
                        {index + 1} · {s.name}
                    </Button>
                ))}
            </div>
            <div className="relative h-[32vh] overflow-hidden rounded-md bg-neutral-950" ref={ref}>
                <div
                    key={panel}
                    className="absolute origin-top-left overflow-hidden bg-black"
                    style={{
                        width,
                        height,
                        left: '50%',
                        top: '50%',
                        transform: 'scale(' + scale + ') translate(-50%,-50%)'
                    }}
                >
                    {placement?.name && (
                        <div className="absolute" style={surface}>
                            <WorkspaceFrame
                                key={placement.key}
                                {...props}
                                entry={'slide/' + placement.name}
                            />
                        </div>
                    )}
                    {slide?.layers.map((raw) => {
                        const parsed = LayerSchema.safeParse(raw);
                        if (!parsed.success) return null;
                        const layer = parsed.data,
                            c = layer.config;
                        if (!c.visible) return null;
                        if (layer.type === 'background')
                            return !placement?.name ? (
                                <WallBackgroundCanvas
                                    key={layer.numericId}
                                    layer={layer}
                                    col={col}
                                    row={row}
                                    layout={context.layout}
                                    getNow={Date.now}
                                />
                            ) : null;
                        const key = slide.id + '-' + layer.numericId;
                        return (
                            <div
                                key={key}
                                className="absolute"
                                style={{
                                    width: c.width,
                                    height: c.height,
                                    left: c.cx - c.width / 2 - col * layout.screenWidth,
                                    top: c.cy - c.height / 2 - row * layout.screenHeight,
                                    zIndex: c.zIndex,
                                    filter: toCssFilterString(c.filters),
                                    transform:
                                        'rotate(' +
                                        c.rotation +
                                        'deg) scale(' +
                                        c.scaleX +
                                        ',' +
                                        c.scaleY +
                                        ')'
                                }}
                            >
                                {layer.type === 'web' && layer.url.startsWith('vizzy:') ? (
                                    <WorkspaceFrame
                                        {...props}
                                        context={{ ...context, parameters: layer.programValues }}
                                        entry={layer.url.slice(6)}
                                    />
                                ) : layer.type === 'image' ? (
                                    <img className="size-full" src={layer.url} alt="" />
                                ) : layer.type === 'video' ? (
                                    <video className="size-full" muted controls src={layer.url} />
                                ) : layer.type === 'text' ? (
                                    <div
                                        style={TEXT_BASE_STYLE}
                                        dangerouslySetInnerHTML={{ __html: layer.textHtml }}
                                    />
                                ) : layer.type === 'shape' ? (
                                    <div
                                        className="size-full"
                                        style={{
                                            background: layer.fill,
                                            border:
                                                layer.strokeWidth + 'px solid ' + layer.strokeColor,
                                            borderRadius:
                                                layer.shape === 'oval' ? '50%' : layer.cornerRadius
                                        }}
                                    />
                                ) : layer.type === 'map' ? (
                                    <MapWrapper
                                        projectId={project}
                                        layer={layer}
                                        className="size-full"
                                    />
                                ) : layer.type === 'line' ? (
                                    <svg className="size-full overflow-visible">
                                        {getLinePaths(layer).map((line, i) => (
                                            <polyline
                                                key={i}
                                                fill="none"
                                                stroke={layer.strokeColor}
                                                strokeWidth={layer.strokeWidth}
                                                points={line.join(' ')}
                                            />
                                        ))}
                                    </svg>
                                ) : (
                                    <span className="text-white">
                                        {layer.type} · Preview unavailable
                                    </span>
                                )}
                            </div>
                        );
                    })}
                    {has('application') && (
                        <div
                            style={surface}
                            className="pointer-events-none absolute top-0 left-0 z-[1000001]"
                        >
                            <WorkspaceFrame {...props} entry="application/Project" />
                        </div>
                    )}
                </div>
            </div>
            {has('controller') && (
                <div className="h-64">
                    <WorkspaceFrame {...props} controller entry="controller/Project" />
                </div>
            )}
        </>
    );
}
export function ReleaseReview({
    project,
    stage,
    commit,
    branch,
    onClose
}: {
    branch?: string;
    project: string;
    stage: ProjectStage;
    commit: string;
    onClose: () => void;
}) {
    const source = branch ? project + ':' + branch : project;
    type Target = { wall: string; name: string; revision: number; occupied: boolean };
    const [targets, setTargets] = useState<Target[]>([]);
    const [wall, setWall] = useState(''),
        [active, setActive] = useState(''),
        [token, setToken] = useState('');
    const [plan, setPlan] = useState<Plan>(),
        [step, setStep] = useState('Loading workspace'),
        [error, setError] = useState('');
    const [requestId] = useState(() => crypto.randomUUID());
    const [saved, setSaved] = useState(''),
        [pinned, setPinned] = useState(false);

    async function load() {
        setError('');
        setPlan(undefined);
        setStep('Checking source and presentation');
        try {
            const tree = await workspace<Tree>(source, 'tree');
            setStep('Building and validating slide programs');
            const next = await workspace<Plan>(source, 'review', 'POST', {
                version: tree.version,
                stageCommit: commit
            });
            setTargets(await workspace<Target[]>(source, 'preview-walls').catch(() => []));
            setPlan(next);
            setSaved(next.mutable ? '' : commit);
            setPinned(next.pinned);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setStep('');
        }
    }
    useEffect(() => {
        void load();
    }, []);
    async function snapshot(plan: Plan) {
        if (saved) return saved;
        setStep('Saving reviewed stage snapshot');
        const { id } = await workspace<{ id: string }>(source, 'freeze', 'POST', {
            stageCommit: commit,
            contentRevision: plan.contentRevision,
            requestId,
            version: plan.version
        });
        setSaved(id);
        return id;
    }
    async function preview() {
        const target = targets.find((t) => t.wall === wall);
        if (!plan || !target || !active) return;
        if (
            !token &&
            !window.confirm(
                'Preview on ' +
                    target.name +
                    ' for five minutes? ' +
                    (target.occupied
                        ? 'The current gallery display will be interrupted.'
                        : 'The wall will show the selected slide.')
            )
        )
            return;
        setError('');
        try {
            const id = await snapshot(plan);
            setStep(token ? 'Ending wall preview' : 'Preparing wall preview');
            const result = await workspace<{ token?: string }>(source, 'wall-preview', 'POST', {
                commit: id,
                wall,
                artifact: plan.artifact,
                revision: target.revision,
                slide: active,
                token: token || undefined
            });
            setToken(result.token ?? '');
            if (!result.token) setTargets(await workspace<Target[]>(source, 'preview-walls'));
        } catch (e) {
            setError((e as Error).message);
            if ((e as Error).message === 'Preview has ended') setToken('');
        } finally {
            setStep('');
        }
    }
    async function publish() {
        if (!plan) return;
        if (
            plan.impact?.primary &&
            plan.impact.incompatible.length &&
            !window.confirm(
                'Replace incompatible checkpoints for ' +
                    plan.impact.incompatible.join(', ') +
                    '? Restoring an earlier release will not restore the old checkpoint.'
            )
        )
            return;
        setError('');
        try {
            const id = await snapshot(plan);
            if (!pinned) {
                setStep('Verifying and pinning the build');
                await workspace(source, 'releases', 'POST', {
                    stageCommit: id,
                    version: plan.version,
                    artifact: plan.artifact
                });
                setPinned(true);
            }
            setStep('Publishing stage');
            await $publishCommit({
                data: {
                    projectId: project,
                    stageId: stage.id,
                    commitId: id,
                    expectedPublished: plan.published,
                    expectedPrimary: plan.impact?.primary
                }
            });
            onClose();
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setStep('');
        }
    }
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !step) onClose();
            }}
        >
            <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
                <DialogTitle>Review and publish · {stage.name}</DialogTitle>
                <DialogDescription>
                    Existing walls keep their current release. Preview uses isolated data. Live
                    feeds and commands are unavailable.
                </DialogDescription>
                {plan && (
                    <>
                        {plan.impact && (
                            <section className="rounded-md border p-3 text-sm">
                                <h3 className="font-medium">Publication impact</h3>
                                <p>
                                    {plan.impact.walls} bound walls keep their presentation
                                    revisions.{' '}
                                    {plan.impact.primary
                                        ? 'This default stage determines project services for all walls, including older releases. Services omitted here will stop.'
                                        : 'Project services continue to use the default stage.'}
                                </p>
                                {plan.impact.primary && plan.impact.stopped.length > 0 && (
                                    <p>Stop · {plan.impact.stopped.join(', ')}</p>
                                )}
                                {plan.impact.primary && plan.impact.incompatible.length > 0 && (
                                    <p>
                                        Incompatible checkpoints ·{' '}
                                        {plan.impact.incompatible.join(', ')}
                                    </p>
                                )}
                                {plan.impact.primary && plan.impact.paused.length > 0 && (
                                    <p>Remain paused · {plan.impact.paused.join(', ')}</p>
                                )}
                            </section>
                        )}
                        {plan.comparison && (
                            <section className="space-y-1 rounded-md border p-3 text-sm">
                                <h3 className="font-medium">
                                    Changes from published revision {plan.published?.slice(-8)}
                                </h3>
                                <p className="text-xs text-muted-foreground">
                                    {plan.comparison.artifact
                                        ? 'Source ' +
                                          plan.comparison.source?.slice(0, 10) +
                                          ' · Build ' +
                                          plan.comparison.artifact.slice(0, 12)
                                        : 'Canvas only'}
                                </p>
                                {plan.pinned && (
                                    <p>
                                        Restoring switches future launches and scheduled tasks to
                                        this pinned build. Current walls, stored records and the
                                        working copy stay as they are.
                                    </p>
                                )}
                                {plan.comparison.changes.length ? (
                                    <ul className="max-h-36 overflow-auto">
                                        {plan.comparison.changes.map((change, i) => (
                                            <li key={i}>
                                                <strong>{change.action}</strong>{' '}
                                                {change.from && change.from !== change.label
                                                    ? change.from + ' → '
                                                    : ''}
                                                {change.label}
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p>No slide, program or schedule changes detected.</p>
                                )}
                            </section>
                        )}
                        <ComposedPreview
                            select={setActive}
                            plan={plan}
                            project={project}
                            stage={stage}
                        />
                        {targets.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2">
                                <select
                                    className="rounded border bg-background p-1 text-sm"
                                    aria-label="Preview wall"
                                    disabled={!!step || !!token}
                                    value={wall}
                                    onChange={(e) => setWall(e.target.value)}
                                >
                                    <option value="">Choose a preview wall</option>
                                    {targets.map((t) => (
                                        <option key={t.wall} value={t.wall}>
                                            {t.name}
                                            {t.occupied ? ' (gallery active)' : ''}
                                        </option>
                                    ))}
                                </select>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!wall || !!step || !active}
                                    onClick={preview}
                                >
                                    {token ? 'End wall preview' : 'Preview selected slide on wall'}
                                </Button>
                                {token && (
                                    <small>
                                        Closing this dialog leaves preview running for up to five
                                        minutes.
                                    </small>
                                )}
                            </div>
                        )}
                        <div className="rounded-md border p-3 text-sm">
                            <p className="font-mono text-xs">
                                Source {plan.source.slice(0, 10)} · Build{' '}
                                {plan.artifact.slice(0, 12)} · {pinned ? 'Pinned' : 'New release'}
                            </p>
                            {!!plan.media?.length && (
                                <section aria-label="Linked media" className="mt-3">
                                    <h3 className="font-medium">Linked media</h3>
                                    <p className="text-xs">
                                        All programs can read these versions, including available
                                        image sizes.
                                    </p>
                                    <ul>
                                        {plan.media.map((item) => (
                                            <li className="border-b py-1 break-all" key={item.path}>
                                                <code>{item.path}</code> · {item.name} ·{' '}
                                                <span title={item.version}>
                                                    Version {item.version.slice(0, 12)}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}
                            <h3 className="mt-3 font-medium">Programs and dependencies</h3>
                            {plan.programs.map((p) => (
                                <details key={p.kind + '/' + p.name} className="border-b py-1">
                                    <summary className="cursor-pointer">
                                        {p.kind}/{p.name} ·{' '}
                                        {p.uses.length
                                            ? p.uses.length + ' placements'
                                            : p.kind === 'element' || p.kind === 'slide'
                                              ? 'No placements'
                                              : 'Project'}
                                        {p.dependencies?.length
                                            ? ' · ' + p.dependencies.length + ' imports'
                                            : ''}
                                    </summary>
                                    <div className="pl-4 text-xs">
                                        <code>{p.path}</code>
                                        {p.uses.map((use, i) => (
                                            <p key={i}>{use}</p>
                                        ))}
                                        <p>
                                            {p.dependencies === undefined
                                                ? 'Import details unavailable for this build'
                                                : p.dependencies.length
                                                  ? 'Imports ' + p.dependencies.join(', ')
                                                  : 'No local imports'}
                                        </p>
                                    </div>
                                </details>
                            ))}
                            {Object.entries(plan.services ?? {}).map(([name, s]) => (
                                <p key={name}>
                                    Service {name} ·{' '}
                                    {s.mode === 'always' ? 'Always running' : 'On demand'} · v
                                    {s.version}
                                    {s.warm ? ' · Warm standby' : ''} · default stage only
                                </p>
                            ))}{' '}
                            {Object.keys(plan.schedules).length > 0 && (
                                <p className="mt-2 font-medium">
                                    Publishing enables{' '}
                                    {Object.entries(plan.schedules)
                                        .map(
                                            ([name, n]) =>
                                                name +
                                                ' every ' +
                                                n +
                                                ' seconds' +
                                                (plan.boundTasks?.includes(name)
                                                    ? ' (also while bound)'
                                                    : '')
                                        )
                                        .join(', ')}
                                </p>
                            )}
                        </div>
                    </>
                )}
                {step && (
                    <div role="status">
                        <progress className="mr-3" />
                        {step}…
                    </div>
                )}
                {error && (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                )}
                <div className="flex justify-end gap-2">
                    <Button variant="outline" disabled={!!step} onClick={onClose}>
                        Close
                    </Button>
                    {error && (
                        <Button variant="outline" disabled={!!step || !!token} onClick={load}>
                            Refresh review
                        </Button>
                    )}
                    {plan && (
                        <Button disabled={!!step || !!token} onClick={publish}>
                            {plan.pinned && plan.published
                                ? 'Restore pinned release'
                                : pinned
                                  ? 'Publish pinned revision'
                                  : 'Pin and publish'}
                        </Button>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
