import { PresentationIcon } from '@phosphor-icons/react';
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
/**
 * The presentations and slides that run this project's code, and the one live edits go to: the
 * one the user chose, else one on a wall, else one that uses the open entry.
 */
export function useLiveSessions(
    link: StudioLink | undefined,
    entry: string | undefined,
    onSelect: (session?: Session) => void
) {
    const id = link?.source ?? '';
    const [selected, setSelected] = useState('');
    const { data = [], refetch } = useQuery({
        queryKey: ['studio-sessions', id],
        queryFn: () => workspace<Session[]>(id, 'sessions'),
        refetchInterval: 5000,
        enabled: !!link
    });
    const active = link
        ? (data.find((s) => sessionKey(s) === selected) ??
          data.find((s) => s.walls.length) ??
          data.find((s) => entry && s.entries.includes(entry)) ??
          data[0])
        : undefined;
    useEffect(() => {
        if (!link) return;
        link.onSessions = () => {
            void refetch();
        };
        return () => {
            link.onSessions = undefined;
        };
    }, [link, refetch]);
    useEffect(() => {
        if (!link) return;
        link.select(active);
        onSelect(active);
    }, [link, active, onSelect]);
    return { sessions: link ? data : [], active, choose: setSelected };
}

const sessionKey = (s: Session) => s.commit + '/' + s.slide;

/**
 * Which presentation and slide receive live edits, with a way to open it (preview panel header).
 */
export function LiveSessionPicker({
    project,
    sessions,
    active,
    onChoose
}: {
    project: string;
    sessions: Session[];
    active?: Session;
    onChoose: (key: string) => void;
}) {
    if (!active) return null;
    return (
        <span className="flex min-w-0 items-center gap-1">
            <select
                className="max-w-44 min-w-0 truncate rounded-ctl border border-line bg-field px-1 py-0.5"
                aria-label="Presentation and slide for live editing"
                title="Presentation and slide for live editing"
                value={sessionKey(active)}
                onChange={(e) => onChoose(e.target.value)}
            >
                {sessions.map((s) => (
                    <option key={sessionKey(s)} value={sessionKey(s)}>
                        {s.stage} / {s.name}
                        {s.walls.length ? ' · Live' : ''}
                    </option>
                ))}
            </select>
            <NewTabAnchor
                className="shrink-0 rounded-ctl p-1 text-text-2 hover:bg-hover hover:text-text"
                href={'/quarry/editor/' + project + '/' + sessionKey(active)}
                title="Show in presentation"
                aria-label="Show in presentation"
            >
                <PresentationIcon className="size-4" aria-hidden />
            </NewTabAnchor>
        </span>
    );
}

/** The Studio bar's part of live editing: the LIVE state, wall progress and *Show on wall*. */
export function StudioLive({ link, active }: { link: StudioLink; active?: Session }) {
    const [progress, setProgress] = useState<
        Record<string, { at: number; ready: number; total: number; done: boolean }>
    >({});
    const [targetWall, setTargetWall] = useState('');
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
        return () => {
            timers.forEach((timer) => clearTimeout(timer));
            link.onProgress = undefined;
        };
    }, [link]);
    if (!active) return null;
    const project = link.source.split(':')[0];
    const wall = active.walls.includes(targetWall) ? targetWall : active.walls[0];
    const preparing = wall && progress[wall] && !progress[wall].done ? progress[wall] : undefined;
    return (
        <>
            {active.walls.length > 1 ? (
                <select
                    className="max-w-44 min-w-0 shrink truncate rounded-ctl border border-line bg-field p-1.5 text-signal"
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
                wall && (
                    <strong
                        className="min-w-0 shrink truncate text-signal"
                        title={'Live · ' + wall}
                    >
                        Live · {wall}
                    </strong>
                )
            )}
            {preparing && (
                <output
                    className="min-w-0 shrink truncate text-text-2"
                    title={
                        'Preparing · ' + preparing.ready + '/' + preparing.total + ' gateways ready'
                    }
                >
                    Preparing · {preparing.ready}/{preparing.total} gateways ready
                </output>
            )}
            <WallBindingBar
                key={sessionKey(active)}
                engine={link}
                target={{
                    layout: active.layout,
                    projectId: project,
                    commitId: active.commit,
                    activeSlideId: active.slide
                }}
                boundWallId={wall ?? null}
            />
        </>
    );
}
