import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, useRef } from 'react';

import { NewTabAnchor } from '~/components/NewTabLink';
import { getDeterministicCursorColor } from '~/lib/cursorColor';
import { StudioLink, type Collaborator, type Session } from '~/lib/studioLink';
import { workspace } from '~/lib/workspaceClient';

import { WallBindingBar } from './WallBindingBar';

export function useDraft(source: string, version?: number) {
    const [result, setResult] = useState<{
        hash?: string;
        version: number;
        error?: string;
        source: string;
    }>();
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (!version) return;
        let cancelled = false;
        const timer = setTimeout(() => {
            void workspace<{ version: number; hash?: string; error?: string }>(
                source,
                'draft-build',
                'POST',
                { version }
            )
                .then((next) => {
                    if (!cancelled) setResult({ ...next, source });
                })
                .catch((e) => {
                    if (!cancelled)
                        setResult((old) => ({
                            source,
                            version,
                            hash: old?.source === source ? old.hash : undefined,
                            error: e.message
                        }));
                });
        }, 110);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [source, version, retry]);
    const current = result?.source === source ? result : undefined;
    return {
        hash: current?.hash,
        updating: current?.version !== version,
        error: current?.version === version ? current?.error : undefined,
        retry: () => setRetry((n) => n + 1)
    };
}
export function useStudioLink(id: string, refresh: () => void) {
    const [link, setLink] = useState<StudioLink>();
    const [people, setPeople] = useState<Collaborator[]>([]);
    const callback = useRef(refresh);
    callback.current = refresh;
    useEffect(() => {
        const client = new StudioLink(id);
        client.onChange = () => callback.current();
        client.onPeers = setPeople;
        setLink(client);
        const focus = () => callback.current();
        window.addEventListener('focus', focus);
        return () => {
            window.removeEventListener('focus', focus);
            client.destroy();
        };
    }, [id]);
    return { link, people };
}
export function People({ list }: { list: Collaborator[] }) {
    return (
        <>
            {list.map((p) => (
                <span
                    key={p.peer}
                    title={p.user + ' · ' + p.path}
                    className="inline-flex max-w-24 items-center gap-1 text-xs"
                >
                    <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ background: getDeterministicCursorColor(p.user) }}
                    />
                    <span className="truncate">{p.name}</span>
                </span>
            ))}
        </>
    );
}
export function StudioLive({
    link,
    entry,
    onSelect
}: {
    onSelect: (session?: Session) => void;
    link: StudioLink;
    entry?: string;
}) {
    const id = link.source;
    const [progress, setProgress] = useState<
        Record<string, { at: number; ready: number; total: number; done: boolean }>
    >({});
    const [targetWall, setTargetWall] = useState('');
    const [selected, setSelected] = useState('');
    const { data = [], refetch } = useQuery({
        queryKey: ['studio-sessions', id],
        queryFn: () => workspace<Session[]>(id, 'sessions'),
        refetchInterval: 5000
    });
    const key = (s: Session) => s.commit + '/' + s.slide;
    const active =
        data.find((s) => key(s) === selected) ??
        data.find((s) => s.walls.length) ??
        data.find((s) => entry && s.entries.includes(entry)) ??
        data[0];
    useEffect(() => {
        const timers = new Map<string, ReturnType<typeof setTimeout>>();
        link.onProgress = (p) => {
            clearTimeout(timers.get(p.wall));
            if (!p.done)
                timers.set(
                    p.wall,
                    setTimeout(
                        () =>
                            setProgress((old) =>
                                old[p.wall]?.at === p.at
                                    ? { ...old, [p.wall]: { ...p, done: true } }
                                    : old
                            ),
                        5000
                    )
                );
            setProgress((old) => ((old[p.wall]?.at ?? 0) > p.at ? old : { ...old, [p.wall]: p }));
        };
        link.onSessions = () => {
            void refetch();
        };
        return () => {
            timers.forEach((timer) => clearTimeout(timer));
            link.onProgress = undefined;
            link.onSessions = undefined;
        };
    }, [link, refetch]);
    useEffect(() => {
        link.select(active);
        onSelect(active);
    }, [link, active, onSelect]);
    if (!active) return null;
    const project = id.split(':')[0];
    const wall = active.walls.includes(targetWall) ? targetWall : active.walls[0];
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <select
                className="max-w-44 truncate rounded border bg-background p-1.5"
                aria-label="Presentation and slide for live editing"
                value={key(active)}
                onChange={(e) => setSelected(e.target.value)}
            >
                {data.map((s) => (
                    <option key={key(s)} value={key(s)}>
                        {s.stage} / {s.name}
                        {s.walls.length ? ' · Live' : ''}
                    </option>
                ))}
            </select>
            <NewTabAnchor
                className="underline"
                href={'/quarry/editor/' + project + '/' + key(active)}
            >
                Show in presentation
            </NewTabAnchor>
            {active.walls.length > 1 ? (
                <select
                    className="max-w-44 truncate rounded border bg-background p-1.5 text-emerald-700"
                    aria-label="Live wall to disconnect"
                    value={wall}
                    onChange={(e) => setTargetWall(e.target.value)}
                >
                    {active.walls.map((id) => (
                        <option value={id} key={id}>
                            Live · {id}
                        </option>
                    ))}
                </select>
            ) : (
                wall && <strong className="text-emerald-700">Live · {wall}</strong>
            )}
            {wall && progress[wall] && !progress[wall].done && (
                <output>
                    Preparing · {progress[wall].ready}/{progress[wall].total} gateways ready
                </output>
            )}
            <WallBindingBar
                key={key(active)}
                engine={link}
                target={{
                    layout: active.layout,
                    projectId: project,
                    commitId: active.commit,
                    activeSlideId: active.slide
                }}
                boundWallId={wall ?? null}
            />
        </div>
    );
}
