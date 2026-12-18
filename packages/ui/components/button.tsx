import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cn } from '@repo/ui/lib/utils';
import { cva, type VariantProps } from 'class-variance-authority';

/**
 * Buttons (prototype `.btn`). `default` is the filled primary: one per screen. `outline` is the
 * ordinary button; `ghost` is quiet and icon buttons use it; `destructive` and `signal` (LIVE
 * only) are outlined in their colour.
 *
 * Sizes: `default` and `icon` follow `--ctl-h`, so they grow to the 48 px touch size on touch-only
 * devices; `touch` and `touch-primary` are the explicit 48 and 56 px sizes (decision 53); a large
 * primary grows to 56 px on touch-only devices.
 */
const buttonVariants = cva(
    "group/button inline-flex shrink-0 items-center justify-center gap-2 rounded-ctl border bg-clip-padding text-ui font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 aria-invalid:border-err [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    {
        variants: {
            variant: {
                default:
                    'border-transparent bg-primary text-primary-foreground hover:opacity-90 active:opacity-80',
                outline:
                    'border-line-2 bg-transparent text-text hover:border-line-3 hover:bg-hover active:bg-press aria-expanded:bg-press',
                secondary:
                    'border-transparent bg-hover text-text hover:bg-press active:bg-press aria-expanded:bg-press',
                ghost: 'border-transparent bg-transparent text-text-2 hover:bg-hover hover:text-text active:bg-press aria-expanded:bg-hover aria-expanded:text-text aria-pressed:bg-press aria-pressed:text-text',
                destructive:
                    'border-err/50 bg-transparent text-err hover:border-err hover:bg-err-bg active:bg-err-bg',
                signal: 'border-signal/50 bg-transparent text-signal hover:border-signal hover:bg-signal-bg active:bg-signal-bg',
                link: 'h-auto! border-transparent px-0! text-accent-text underline-offset-3 hover:underline'
            },
            size: {
                default: 'h-control px-3',
                xs: "h-6 gap-1 px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
                sm: 'h-7 gap-1.5 px-2.5',
                lg: 'h-control-l rounded-box px-4 text-body touch-only:h-touch',
                touch: 'h-touch rounded-box px-5 text-body',
                'touch-primary': 'h-touch-primary rounded-box px-6 text-body',
                icon: 'size-control',
                'icon-xs': "size-6 [&_svg:not([class*='size-'])]:size-3",
                'icon-sm': 'size-7',
                'icon-lg': 'size-control-l',
                'icon-touch': 'size-touch'
            }
        },
        compoundVariants: [
            {
                variant: 'default',
                size: 'lg',
                className: 'touch-only:h-touch-primary touch-only:px-6'
            }
        ],
        defaultVariants: {
            variant: 'default',
            size: 'default'
        }
    }
);

function Button({
    className,
    variant = 'default',
    size = 'default',
    ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
    return (
        <ButtonPrimitive
            data-slot="button"
            className={cn(buttonVariants({ variant, size, className }))}
            {...props}
        />
    );
}

export { Button, buttonVariants };
