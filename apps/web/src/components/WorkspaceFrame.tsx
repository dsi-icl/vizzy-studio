import { useEffect, useRef, useState } from 'react';

import type { LayerWindow } from '~/lib/layerWindow';
import { signedFetch } from '~/lib/signedFetch';
import type { SlideEvent } from '~/lib/slideNavigation';
import { workspaceUrl } from '~/lib/workspaceClient';
import { followSnapshot, workspaceOffset } from '~/lib/workspaceSnapshots';

export type ControllerActions = {
    slides: { id: string; name: string }[];
    active: string;
    sequence: number;
    goTo?: (id: string) => void;
    images?: { id: number; width: number; height: number }[];
};
type Props = {
    visibility?: LayerWindow;
    actions?: ControllerActions;
    project: string;
    entry: string;
    commit?: string;
    wall?: string;
    preview?: string;
    continuous?: string;
    controller?: boolean;
    portalToken?: string | null;
    context?: Record<string, unknown>;
    slide?: SlideEvent;
    ready?: () => void;
    stillPreview?: boolean;
    editor?: boolean;
};
type Install = {
    wall: string;
    project: string;
    commit: string;
    register: () => () => void;
    build: { id: string; at: number; hash: string; version: number };
};
export function WorkspaceFrame(props: Props) {
    if (!props.wall || !props.commit || props.preview) return <Frame {...props} />;
    return (
        <LiveFrame
            key={JSON.stringify([props.project, props.wall, props.commit, props.entry])}
            {...props}
        />
    );
}
function LiveFrame(props: Props) {
    const [current, setCurrent] = useState('');
    const [pending, setPending] = useState<Install['build']>();
    const [prepared, setPrepared] = useState('');
    const report = useRef<(() => void) | undefined>(undefined);
    const newest = useRef({ version: -1, at: 0 });
    const visible = useRef('');
    useEffect(() => {
        const receive = (e: Event) => {
            const { project, commit, wall, build } = (e as CustomEvent<Install>).detail;
            if (
                project !== props.project ||
                commit !== props.commit ||
                wall !== props.wall ||
                build.version < newest.current.version ||
                (build.version === newest.current.version && build.at <= newest.current.at)
            )
                return;
            newest.current = build;
            report.current = (e as CustomEvent<Install>).detail.register();
            if (visible.current === build.hash) {
                report.current();
                setPending(undefined);
                return;
            }
            setPending(build);
            setPrepared('');
        };
        window.addEventListener('vizzy:install', receive);
        const activate = (e: Event) => {
            const { id, at } = (e as CustomEvent<{ id: string; at: number }>).detail;
            setPending((p) => (p?.id === id ? { ...p, at: Math.min(p.at, at) } : p));
        };
        window.addEventListener('vizzy:activate', activate);
        return () => {
            window.removeEventListener('vizzy:install', receive);
            window.removeEventListener('vizzy:activate', activate);
        };
    }, [props.project, props.commit, props.wall]);
    useEffect(() => {
        if (!pending || prepared !== pending.hash) return;
        report.current?.();
        let frame = 0;
        const tick = () => {
            if (Date.now() + workspaceOffset(!!props.controller) < pending.at) {
                frame = requestAnimationFrame(tick);
                return;
            }
            visible.current = pending.hash;
            setCurrent(pending.hash);
            setPending(undefined);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [pending, prepared, props.controller]);
    return (
        <>
            {[current, ...(pending && pending.hash !== current ? [pending.hash] : [])].map(
                (hash) => (
                    <div
                        key={hash}
                        className={
                            hash === current
                                ? 'contents'
                                : 'pointer-events-none invisible absolute inset-0'
                        }
                    >
                        <Frame
                            {...props}
                            draft={hash}
                            ready={hash === current ? props.ready : undefined}
                            prepared={hash === current ? undefined : () => setPrepared(hash)}
                        />
                    </div>
                )
            )}
        </>
    );
}
function Frame({
    visibility,
    draft,
    actions,
    prepared,
    project,
    entry,
    commit,
    wall,
    preview,
    controller,
    continuous,
    portalToken,
    context,
    slide,
    editor,
    stillPreview,
    ready
}: Props & { draft?: string; prepared?: () => void }) {
    const frame = useRef<HTMLIFrameElement>(null);
    const [loaded, setLoaded] = useState<{
        key: string;
        code: string;
        defaults?: Record<string, unknown>;
    }>();
    const refs = useRef({ ready, context, slide, prepared, actions });
    const unsubscribe = useRef<() => void>(undefined);
    const port = useRef<MessagePort | null>(null);
    useEffect(() => {
        refs.current = { ready, context, slide, prepared, actions };
    }, [ready, context, slide, prepared, actions]);
    useEffect(() => {
        if (slide) port.current?.postMessage({ type: 'slide_change', slide });
    }, [slide]);
    useEffect(() => {
        if (!wall || preview) return;
        // A quiet application may never publish a new state snapshot.
        const timer = setInterval(() => sendClock(port.current, !!controller), 2000);
        return () => clearInterval(timer);
    }, [wall, preview, controller]);
    const params = new URLSearchParams({
        entry,
        commit: commit ?? '',
        ...(preview ? { preview } : {}),
        wall: wall ?? '',
        ...(continuous ? { continuous: '1', session: continuous } : {}),
        ...(draft ? { draft } : {})
    }).toString();
    const base = workspaceUrl(project);
    const credential = controller && wall && !preview ? portalToken : null;
    const token = useRef(credential);
    useEffect(
        () =>
            visibility?.subscribe((state) =>
                port.current?.postMessage({ type: 'layer_window', state })
            ),
        [visibility]
    );
    const hasGrant = !!credential;
    useEffect(() => {
        token.current = credential;
    }, [credential]);
    useEffect(() => {
        const grant = token.current;
        let live = true;
        const abort = new AbortController();

        void signedFetch(
            base + 'program?' + params,
            {
                signal: abort.signal,
                headers: grant ? { authorization: 'Bearer ' + grant } : undefined
            },
            wall && !grant && !editor
                ? { deviceKind: controller ? 'controller' : 'wall', wallId: wall }
                : undefined
        )
            .then(async (res) => {
                if (!res.ok) throw Error('Program unavailable');
                const data = await res.json();
                if (live) {
                    setLoaded({
                        key: base + params,
                        code: data.code ?? '',
                        defaults: data.defaults
                    });
                    if (!data.code) {
                        refs.current.ready?.();
                        if (data.draft === draft) refs.current.prepared?.();
                    }
                }
            })
            .catch(() => {
                if (live) refs.current.ready?.();
            });
        return () => {
            live = false;
            abort.abort();
            unsubscribe.current?.();
            port.current?.close();
        };
    }, [base, controller, params, wall, hasGrant, draft]);
    const code = loaded?.key === base + params ? loaded.code : '';
    if (!code) return null;
    return (
        <iframe
            ref={frame}
            referrerPolicy="no-referrer"
            title={entry}
            sandbox="allow-scripts"
            className="block h-full w-full border-0 bg-transparent"
            src="/workspace-host.html"
            onLoad={() => {
                const channel = new MessageChannel();
                unsubscribe.current?.();
                port.current?.close();
                port.current = channel.port1;
                channel.port1.onmessage = async ({ data }) => {
                    if (data?.type === 'studio_ready') {
                        if (!draft) visibility?.ready();
                        refs.current.prepared?.();
                        return;
                    }
                    if (data?.type === 'read_clock') {
                        if (wall && !preview) sendClock(channel.port1, !!controller);
                        return;
                    }
                    if (data?.type === 'follow_public') {
                        unsubscribe.current?.();
                        if (continuous && preview)
                            unsubscribe.current = followSnapshot(
                                '@studio',
                                project,
                                continuous,
                                channel.port1
                            );
                        else if (wall && commit && !preview)
                            unsubscribe.current = followSnapshot(
                                wall,
                                project,
                                commit,
                                channel.port1,
                                !!controller,
                                visibility
                            );
                        else
                            channel.port1.postMessage({
                                type: 'workspace_public',
                                value: null,
                                generation: 'preview',
                                sequence: 0,
                                updated: 0
                            });
                        return;
                    }
                    if (data?.type === 'unfollow_public') {
                        unsubscribe.current?.();
                        return;
                    }
                    if (!data || typeof data.name !== 'string' || typeof data.id !== 'string')
                        return;
                    try {
                        if (
                            data.name === '#presentation' ||
                            data.name === '#navigate' ||
                            data.name === '#zoom'
                        ) {
                            const ops = refs.current.actions;
                            if (!controller || !entry.startsWith('controller/') || !ops)
                                throw Error('Controller unavailable');
                            const { slides, active, sequence, goTo, images = [] } = ops;
                            const grant = token.current;
                            const canZoom = !!grant && !!goTo && !preview && images.length > 0;
                            if (data.name === '#zoom') {
                                const { id, expected, sequence: before, zoom } = data.input ?? {};
                                if (
                                    !canZoom ||
                                    expected !== active ||
                                    sequence !== before ||
                                    !images.some((image) => image.id === id)
                                )
                                    throw Error('Image unavailable');
                                const res = await fetch(
                                    '/api/portal/v1/slides/' +
                                        encodeURIComponent(active) +
                                        '/images/' +
                                        id +
                                        '/zoom',
                                    {
                                        method: 'POST',
                                        headers: {
                                            authorization: 'Bearer ' + grant,
                                            'content-type': 'application/json'
                                        },
                                        body: JSON.stringify(zoom)
                                    }
                                );
                                if (!res.ok) throw Error('Zoom unavailable');
                                channel.port1.postMessage({
                                    id: data.id,
                                    result: { requested: id }
                                });
                                return;
                            }
                            if (data.name === '#presentation')
                                channel.port1.postMessage({
                                    id: data.id,
                                    result: {
                                        slides,
                                        active,
                                        sequence,
                                        canNavigate: !!goTo,
                                        canZoom,
                                        images,
                                        preview: !!preview
                                    }
                                });
                            else {
                                const { id, expected, sequence: before } = data.input ?? {};
                                if (
                                    !goTo ||
                                    expected !== active ||
                                    sequence !== before ||
                                    !slides.some((s) => s.id === id)
                                )
                                    throw Error('Navigation unavailable');
                                goTo(id);
                                channel.port1.postMessage({
                                    id: data.id,
                                    result: { requested: id }
                                });
                            }
                            return;
                        }
                        const grant = token.current;
                        const res = await signedFetch(
                            base + 'call?' + params,
                            {
                                method: 'POST',
                                headers: {
                                    'content-type': 'application/json',
                                    'x-vizzy-workspace': '1',
                                    ...(grant ? { authorization: 'Bearer ' + grant } : {})
                                },
                                body: JSON.stringify({ name: data.name, input: data.input })
                            },
                            wall && !grant && !editor
                                ? { deviceKind: controller ? 'controller' : 'wall', wallId: wall }
                                : undefined
                        );
                        channel.port1.postMessage({ ...(await res.json()), id: data.id });
                    } catch {
                        channel.port1.postMessage({ id: data.id, error: 'Function unavailable' });
                    }
                };
                frame.current?.contentWindow?.postMessage(
                    {
                        code,
                        stillPreview: Boolean(stillPreview && preview && !wall),
                        context: {
                            ...refs.current.context,
                            ...(visibility ? { visibility: visibility.current } : {}),
                            ...(entry.startsWith('element/')
                                ? {
                                      parameters: {
                                          ...loaded?.defaults,
                                          ...(refs.current.context?.parameters as Record<
                                              string,
                                              unknown
                                          >)
                                      }
                                  }
                                : {}),
                            slide: refs.current.slide
                        }
                    },
                    '*',
                    [channel.port2]
                );
                refs.current.ready?.();
            }}
        />
    );
}

function sendClock(port: MessagePort | null, controller: boolean) {
    port?.postMessage({ type: 'workspace_clock', clockOffset: workspaceOffset(controller) });
}
