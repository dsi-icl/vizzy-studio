import { useEffect, useMemo, useRef, useState } from 'react';

import { diffLimits, diffTooLarge } from '~/lib/codeDiff';

/** Width from which both versions sit side by side; narrower diffs use one unified column. */
const splitWidth = 900;

/**
 * The one renderer for code differences: a read-only CodeMirror merge view with the code editor's
 * theme, language and token colours. Added and removed lines, changed characters within a line,
 * and long unchanged stretches folded. Texts past `diffLimits` are never handed to it.
 */
export function CodeDiff({
    before,
    after,
    path,
    label
}: {
    before: string;
    after: string;
    path: string;
    label: string;
}) {
    const frame = useRef<HTMLElement>(null);
    const host = useRef<HTMLDivElement>(null);
    const [split, setSplit] = useState(false);
    const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
    const same = before === after;
    const tooLarge = useMemo(
        () => (same ? undefined : diffTooLarge(before, after)),
        [same, before, after]
    );
    useEffect(() => {
        const node = frame.current;
        if (!node) return;
        const observer = new ResizeObserver(([entry]) =>
            setSplit(entry.contentRect.width >= splitWidth)
        );
        observer.observe(node);
        return () => observer.disconnect();
    }, []);
    useEffect(() => {
        const parent = host.current;
        if (same || tooLarge || !parent) return;
        let disposed = false;
        let destroy: (() => void) | undefined;
        setState('loading');
        void Promise.all([
            import('@codemirror/merge'),
            import('@codemirror/view'),
            import('@codemirror/state'),
            import('@codemirror/lang-javascript'),
            import('~/lib/studioEditor')
        ])
            .then(
                ([
                    { MergeView, unifiedMergeView },
                    { EditorView, lineNumbers },
                    { EditorState },
                    { javascript },
                    { isScript, studioTheme }
                ]) => {
                    if (disposed) return;
                    const looks: ReturnType<typeof studioTheme>[] = [];
                    const editor = (name: string) => {
                        const look = studioTheme();
                        looks.push(look);
                        return [
                            look.extension,
                            EditorView.theme({ '&.cm-editor': { height: 'auto' } }),
                            lineNumbers(),
                            EditorState.readOnly.of(true),
                            EditorView.editable.of(false),
                            EditorView.contentAttributes.of({ 'aria-label': label + ', ' + name }),
                            isScript(path) ? javascript({ typescript: true, jsx: true }) : []
                        ];
                    };
                    const shared = {
                        collapseUnchanged: { margin: 3, minSize: 4 },
                        diffConfig: { timeout: diffLimits.timeout }
                    };
                    if (split) {
                        const view = new MergeView({
                            ...shared,
                            parent,
                            a: { doc: before, extensions: editor('before') },
                            b: { doc: after, extensions: editor('after') }
                        });
                        looks[0].attach(view.a);
                        looks[1].attach(view.b);
                        destroy = () => view.destroy();
                    } else {
                        const view = new EditorView({
                            parent,
                            doc: after,
                            extensions: [
                                editor('changes'),
                                unifiedMergeView({
                                    ...shared,
                                    original: before,
                                    mergeControls: false
                                })
                            ]
                        });
                        looks[0].attach(view);
                        destroy = () => view.destroy();
                    }
                    const close = destroy;
                    destroy = () => {
                        for (const look of looks) look.close();
                        close();
                    };
                    setState('ready');
                }
            )
            .catch(() => !disposed && setState('failed'));
        return () => {
            disposed = true;
            destroy?.();
        };
    }, [same, tooLarge, before, after, path, label, split]);
    return (
        <section ref={frame} className="min-w-0">
            <h4 className="mb-2 font-medium">{label}</h4>
            {same ? (
                <p className="rounded border px-3 py-2 text-xs text-muted-foreground">
                    No text changes
                </p>
            ) : tooLarge ? (
                <p role="note" className="rounded border px-3 py-2 text-xs text-muted-foreground">
                    Diff too large to show: the file has {tooLarge}. Compare it locally with Git.
                </p>
            ) : (
                <div
                    data-code-diff={split ? 'split' : 'unified'}
                    className="max-h-[40vh] overflow-auto rounded border text-xs"
                >
                    {state !== 'ready' && (
                        <p className="px-3 py-2 text-muted-foreground">
                            {state === 'failed'
                                ? 'Could not load the difference view.'
                                : 'Loading differences…'}
                        </p>
                    )}
                    <div ref={host} />
                </div>
            )}
        </section>
    );
}
