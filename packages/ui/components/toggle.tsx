import { Toggle as TogglePrimitive } from '@base-ui/react/toggle';
import { cn } from '@repo/ui/lib/utils';
import { cva, type VariantProps } from 'class-variance-authority';

/** A button that stays pressed (prototype `.icon-btn[aria-pressed]`). */
const toggleVariants = cva(
    "inline-flex items-center justify-center gap-1.5 rounded-ctl border border-transparent text-ui font-medium whitespace-nowrap text-text-2 transition-colors outline-none hover:bg-hover hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45 data-pressed:bg-press data-pressed:text-text [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    {
        variants: {
            variant: {
                default: '',
                outline: 'border-line-2 hover:border-line-3'
            },
            size: {
                default: 'h-control min-w-control px-2',
                sm: 'h-7 min-w-7 px-2',
                lg: 'h-control-l min-w-control-l px-3'
            }
        },
        defaultVariants: {
            variant: 'default',
            size: 'default'
        }
    }
);

function Toggle({
    className,
    variant = 'default',
    size = 'default',
    ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
    return (
        <TogglePrimitive
            data-slot="toggle"
            className={cn(toggleVariants({ variant, size, className }))}
            {...props}
        />
    );
}

export { Toggle };
