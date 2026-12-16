import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, type Extension } from '@codemirror/state';
import { EditorView, hoverTooltip } from '@codemirror/view';
import { tags } from '@lezer/highlight';

import type { Hint, Reply } from './studioTypes.worker';

const darkTheme = [
    EditorView.theme(
        {
            '&': { backgroundColor: 'var(--background)', color: 'var(--foreground)' },
            '.cm-content': { caretColor: 'var(--foreground)' },
            '.cm-cursor,.cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
            '.cm-gutters,.cm-tooltip,.cm-panels': {
                backgroundColor: 'var(--muted)',
                color: 'var(--foreground)',
                borderColor: 'var(--border)'
            },
            '.cm-activeLine,.cm-activeLineGutter': { backgroundColor: '#92b4ff14' },
            '&.cm-focused .cm-selectionBackground,.cm-selectionBackground,.cm-content ::selection':
                { backgroundColor: '#38507e' },
            '.cm-tooltip-autocomplete ul li[aria-selected]': {
                backgroundColor: '#36527e',
                color: '#fff'
            },
            '.cm-matchingBracket': { backgroundColor: '#3c5267' }
        },
        { dark: true }
    ),
    syntaxHighlighting(
        HighlightStyle.define([
            { tag: [tags.keyword, tags.modifier], color: '#d6a4ff' },
            { tag: [tags.string, tags.regexp], color: '#ace49d' },
            { tag: [tags.comment], color: '#a1acbb', fontStyle: 'italic' },
            { tag: [tags.number, tags.bool, tags.null], color: '#ffb784' },
            { tag: [tags.typeName, tags.className, tags.tagName], color: '#ffd683' },
            {
                tag: [tags.propertyName, tags.attributeName, tags.function(tags.variableName)],
                color: '#87c5ff'
            },
            { tag: [tags.operator, tags.special(tags.variableName)], color: '#78ded6' }
        ])
    )
];

export function studioEditor(path: string) {
    const palette = new Compartment();
    const theme = () => (document.documentElement.classList.contains('dark') ? darkTheme : []);
    const extensions: Extension[] = [palette.of(theme())];
    let next = 0,
        closed = false;
    let worker: Worker | undefined;
    const pending = new Map<number, (r: Reply | null) => void>();
    function stop() {
        closed = true;
        worker?.terminate();
        for (const resolve of pending.values()) resolve(null);
        pending.clear();
    }
    function request(kind: 'hover' | 'complete', text: string, pos: number) {
        if (closed) return Promise.resolve(null);
        if (!worker) {
            worker = new Worker(new URL('./studioTypes.worker.ts', import.meta.url), {
                type: 'module'
            });
            worker.onerror = stop;
            worker.onmessage = ({ data }: { data: Reply }) => {
                pending.get(data.id)?.(data);
                pending.delete(data.id);
            };
        }
        const id = ++next;
        return new Promise<Reply | null>((resolve) => {
            pending.set(id, resolve);
            worker!.postMessage({ kind, id, path, text, pos } satisfies Hint);
        });
    }
    if (/\.[cm]?[jt]sx?$/.test(path)) {
        extensions.push(
            javascriptLanguage.data.of({
                autocomplete: async (ctx: CompletionContext): Promise<CompletionResult | null> => {
                    const token = ctx.matchBefore(/[\w$]*$/);
                    if (!ctx.explicit && !token?.text && !ctx.matchBefore(/\.$/)) return null;
                    const result = await request('complete', ctx.state.doc.toString(), ctx.pos);
                    if (ctx.aborted || !result?.options?.length) return null;
                    return {
                        from: token?.from ?? ctx.pos,
                        options: result.options,
                        validFor: /^[\w$]*$/
                    };
                }
            }),
            hoverTooltip(async (view, pos) => {
                const state = view.state;
                const hint = await request('hover', state.doc.toString(), pos);
                if (!hint?.text || state.doc !== view.state.doc) return null;
                return {
                    pos: hint.from ?? pos,
                    end: hint.to,
                    above: true,
                    create() {
                        const dom = document.createElement('pre');
                        dom.className = 'max-w-sm p-2 text-xs whitespace-pre-wrap wrap-anywhere';
                        dom.textContent = hint.text!;
                        return { dom };
                    }
                };
            })
        );
    }
    const observer = new MutationObserver(() =>
        view?.dispatch({ effects: palette.reconfigure(theme()) })
    );
    let view: EditorView | undefined;
    return {
        extensions,
        attach(editor: EditorView) {
            view = editor;
            observer.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ['class']
            });
        },
        close() {
            observer.disconnect();
            stop();
        }
    };
}
