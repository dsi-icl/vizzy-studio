import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach tailwind-merge the token names from styles/base.css, so `cn('h-7', 'h-control')` and
// `cn('text-ui', 'text-text-2')` resolve as size and colour rather than clashing.
const twMerge = extendTailwindMerge({
    extend: {
        theme: {
            text: ['ui', 'body', 'title', 'display', 'hero'],
            spacing: [
                'control',
                'control-l',
                'touch',
                'touch-primary',
                'bar',
                'bar-context',
                'bar-room',
                'rail',
                'rail-compact',
                'inspector',
                'gutter',
                'glyph-box-w',
                'glyph-box-h'
            ],
            radius: ['stage', 'ctl', 'box'],
            shadow: ['pop', 'sheet'],
            ease: ['standard']
        }
    }
});

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}
