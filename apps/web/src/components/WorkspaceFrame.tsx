import { useEffect, useRef, useState } from 'react';

import { signedFetch } from '~/lib/signedFetch';
import type { SlideEvent } from '~/lib/slideNavigation';
import { workspaceUrl } from '~/lib/workspaceClient';
import { followSnapshot, workspaceOffset } from '~/lib/workspaceSnapshots';

type Props = {
    project: string;
    entry: string;
    commit?: string;
    wall?: string;
    preview?: string;
    controller?: boolean;
    portalToken?: string | null;
    context?: Record<string, unknown>;
    slide?: SlideEvent;
    ready?: () => void;
    stillPreview?: boolean;
};
export function WorkspaceFrame({
    project,
    entry,
    commit,
    wall,
    preview,
    controller,
    portalToken,
    context,
    slide,
    stillPreview,
    ready
}: Props) {
    const frame = useRef<HTMLIFrameElement>(null);
    const [loaded, setLoaded] = useState<{
        key: string;
        code: string;
        defaults?: Record<string, unknown>;
    }>();
    const refs = useRef({ ready, context, slide });
    const unsubscribe = useRef<() => void>(undefined);
    const port = useRef<MessagePort | null>(null);
    useEffect(() => {
        refs.current = { ready, context, slide };
    }, [ready, context, slide]);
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
        preview: preview ?? '',
        wall: wall ?? ''
    }).toString();
    const base = workspaceUrl(project);
    const credential = controller && wall && !preview ? portalToken : null;
    const token = useRef(credential);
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
            wall && !grant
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
                    if (!data.code) refs.current.ready?.();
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
    }, [base, controller, params, wall, hasGrant]);
    const code = loaded?.key === base + params ? loaded.code : '';
    if (!code) return null;
    return (
        <iframe
            ref={frame}
            referrerPolicy="no-referrer"
            title={entry}
            sandbox="allow-scripts"
            className="h-full w-full border-0"
            src="/workspace-host.html"
            onLoad={() => {
                const channel = new MessageChannel();
                unsubscribe.current?.();
                port.current?.close();
                port.current = channel.port1;
                channel.port1.onmessage = async ({ data }) => {
                    if (data?.type === 'read_clock') {
                        if (wall && !preview) sendClock(channel.port1, !!controller);
                        return;
                    }
                    if (data?.type === 'follow_public') {
                        unsubscribe.current?.();
                        if (wall && commit && !preview)
                            unsubscribe.current = followSnapshot(
                                wall,
                                project,
                                commit,
                                channel.port1,
                                !!controller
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
                            wall && !grant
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
