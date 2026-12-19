import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, type Extension } from '@codemirror/state';
import { EditorView, hoverTooltip } from '@codemirror/view';
import { tags } from '@lezer/highlight';

import type { Hint, Reply } from './studioTypes.worker';

const tint = (token: string, percent: number) =>
    'color-mix(in srgb, var(' + token + ') ' + percent + '%, transparent)';

/** Paths the editor treats as JavaScript or TypeScript (with JSX). */
export const isScript = (path: string) => /\.[cm]?[jt]sx?$/.test(path);

/**
 * The code editor's look, from the Foundations tokens, so light and dark follow the page. Every
 * CodeMirror surface is set here (gutters, tooltips, completion, search and lint panels): the
 * shadcn variables the first theme used are gone, which left tooltips and menus without a
 * background over the code.
 */
const look = {
    '&': { backgroundColor: 'var(--bg)', color: 'var(--text)', height: '100%', fontSize: '14px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--mono)', lineHeight: '1.55' },
    '.cm-content': { caretColor: 'var(--text)', outline: 'none' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
    '.cm-gutters': {
        backgroundColor: 'var(--bg)',
        color: 'var(--text-3)',
        borderRight: '1px solid var(--line)'
    },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--hover)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        { backgroundColor: 'var(--accent-bg)' },
    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
        backgroundColor: 'var(--accent-bg)',
        outline: '1px solid var(--line-2)'
    },
    '.cm-foldPlaceholder': {
        backgroundColor: 'var(--raised)',
        color: 'var(--text-2)',
        border: '1px solid var(--line-2)'
    },
    '.cm-tooltip': {
        backgroundColor: 'var(--raised)',
        color: 'var(--text)',
        border: 'none',
        borderRadius: 'var(--r-ctl)',
        boxShadow: 'var(--shadow-pop)',
        overflow: 'hidden'
    },
    // CodeMirror places the menu at the text's edge; the line's leading would leave it over the
    // active line, so it clears the whole line box instead.
    '.cm-tooltip.cm-tooltip-autocomplete.cm-tooltip-below': { marginTop: '4px' },
    '.cm-tooltip.cm-tooltip-autocomplete.cm-tooltip-above': { marginTop: '-4px' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--mono)', maxHeight: '16em' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px', lineHeight: '1.5' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'var(--accent-bg)',
        color: 'var(--text)'
    },
    '.cm-completionDetail': { color: 'var(--text-2)', fontStyle: 'normal' },
    '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--accent-text)' },
    '.cm-completionInfo': { padding: '6px 8px' },
    '.cm-tooltip .cm-tooltip-arrow:before, .cm-tooltip .cm-tooltip-arrow:after': {
        borderTopColor: 'var(--raised)',
        borderBottomColor: 'var(--raised)'
    },
    '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
    '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
    '.cm-textfield': {
        backgroundColor: 'var(--field)',
        color: 'var(--text)',
        border: '1px solid var(--line-2)',
        borderRadius: 'var(--r-ctl)'
    },
    '.cm-button': {
        backgroundColor: 'var(--raised)',
        backgroundImage: 'none',
        color: 'var(--text)',
        border: '1px solid var(--line-2)',
        borderRadius: 'var(--r-ctl)'
    },
    '.cm-searchMatch': { backgroundColor: 'var(--accent-bg)', outline: '1px solid var(--line-2)' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--press)' },
    '.cm-selectionMatch': { backgroundColor: 'var(--hover)' },
    '.cm-diagnostic': { padding: '4px 8px' },
    '.cm-diagnostic-error': { borderLeftColor: 'var(--err)' },
    '.cm-diagnostic-warning': { borderLeftColor: 'var(--warn)' },
    '.cm-diagnostic-info': { borderLeftColor: 'var(--accent)' },
    // Merge view (code differences): removed in the danger colour, added in the success colour,
    // stronger on the characters that changed. Same selectors as @codemirror/merge's base theme.
    '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: tint('--err', 10) },
    '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: tint('--ok', 12) },
    '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText, &.cm-merge-b .cm-deletedText':
        {
            background: tint('--err', 26),
            borderRadius: '2px'
        },
    '&.cm-merge-b .cm-changedText': { background: tint('--ok', 30), borderRadius: '2px' },
    '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { background: 'var(--err)' },
    '&.cm-merge-b .cm-changedLineGutter': { background: 'var(--ok)' },
    '.cm-inlineChangedLineGutter': { background: 'var(--warn)' },
    '.cm-collapsedLines': {
        color: 'var(--text-2)',
        background: 'var(--panel)',
        borderTop: '1px solid var(--line)',
        borderBottom: '1px solid var(--line)',
        fontFamily: 'var(--sans)',
        fontSize: '12px'
    }
};
const highlight = syntaxHighlighting(
    HighlightStyle.define([
        { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: 'var(--tk-k)' },
        { tag: [tags.string, tags.regexp, tags.special(tags.string)], color: 'var(--tk-s)' },
        { tag: [tags.comment], color: 'var(--tk-c)', fontStyle: 'italic' },
        { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--tk-n)' },
        { tag: [tags.typeName, tags.className, tags.tagName], color: 'var(--tk-tag)' },
        {
            tag: [
                tags.propertyName,
                tags.attributeName,
                tags.function(tags.variableName),
                tags.function(tags.propertyName)
            ],
            color: 'var(--tk-f)'
        },
        { tag: [tags.invalid], color: 'var(--err)' }
    ])
);
const lightTheme = [EditorView.theme(look), highlight];
const darkTheme = [EditorView.theme(look, { dark: true }), highlight];

/** The editor's theme and highlighting; follows light and dark like the rest of the page. */
export function studioTheme() {
    const palette = new Compartment();
    const theme = () =>
        document.documentElement.classList.contains('dark') ? darkTheme : lightTheme;
    let view: EditorView | undefined;
    const observer = new MutationObserver(() =>
        view?.dispatch({ effects: palette.reconfigure(theme()) })
    );
    return {
        extension: palette.of(theme()),
        attach(editor: EditorView) {
            view = editor;
            observer.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ['class']
            });
        },
        close: () => observer.disconnect()
    };
}

export function studioEditor(path: string) {
    const look = studioTheme();
    const extensions: Extension[] = [look.extension];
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
    if (isScript(path)) {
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
                        dom.className =
                            'm-0 max-w-sm p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere';
                        dom.textContent = hint.text!;
                        return { dom };
                    }
                };
            })
        );
    }
    return {
        extensions,
        attach: look.attach,
        close() {
            look.close();
            stop();
        }
    };
}
