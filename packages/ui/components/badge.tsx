import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cn } from '@repo/ui/lib/utils';
import { cva, type VariantProps } from 'class-variance-authority';

/**
 * A small label chip (prototype `.fmt-chip`): formats, tags, roles. For a state or a severity use
 * `Status` or `Severity` from `status.tsx`, which always pair an icon with a word.
 */
const badgeVariants = cva(
    'inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[4px] border px-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&>svg]:pointer-events-none [&>svg]:size-3!',
    {
        variants: {
            variant: {
                default: 'border-transparent bg-press text-text',
                secondary: 'border-transparent bg-hover text-text-2',
                outline: 'border-line-2 bg-transparent text-text-2 [a]:hover:text-text',
                destructive: 'border-err/50 bg-err-bg text-err',
                mono: 'border-line-2 bg-transparent font-mono font-normal text-text-2'
            }
        },
        defaultVariants: {
            variant: 'default'
        }
    }
);

function Badge({
    className,
    variant = 'default',
    render,
    ...props
}: useRender.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
    return useRender({
        defaultTagName: 'span',
        props: mergeProps<'span'>(
            {
                className: cn(badgeVariants({ variant }), className)
            },
            props
        ),
        render,
        state: {
            slot: 'badge',
            variant
        }
    });
}

export { Badge };
