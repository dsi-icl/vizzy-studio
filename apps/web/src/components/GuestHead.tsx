import { Logo } from '@repo/ui/components/logo';
import { Link } from '@tanstack/react-router';
import { motion } from 'motion/react';

/*
 * Pieces shared by the sign-in and first-run screens: the heading, the sliding step panel and the
 * six code boxes.
 */

/** Heading: the Vizzy mark (links home), a title and one line. */
export function GuestHead({
    title,
    children
}: {
    title: React.ReactNode;
    children?: React.ReactNode;
}) {
    return (
        <div className="flex flex-col items-center gap-3 text-center">
            <Link to="/" aria-label="Vizzy Studio home" className="rounded-ctl">
                <Logo symbol label={null} className="h-10" />
            </Link>
            <h1 className="text-title font-semibold">{title}</h1>
            {children ? <p className="text-text-2">{children}</p> : null}
        </div>
    );
}

const SLIDE_OFFSET = 40;
const slideVariants = {
    enter: (d: number) => ({ x: d * SLIDE_OFFSET, opacity: 0 }),
    center: { x: 0, opacity: 1 },
    exit: (d: number) => ({ x: d * -SLIDE_OFFSET, opacity: 0 })
};

/** One step of a guest flow; steps slide in the direction of travel inside a one-cell grid. */
export function GuestStep({
    children,
    direction
}: {
    children: React.ReactNode;
    direction: number;
}) {
    return (
        <motion.div
            className="col-start-1 row-start-1 w-full"
            custom={direction}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        >
            {children}
        </motion.div>
    );
}

/** The digits typed so far, one box each; the next box is outlined. */
export function CodeBoxes({ value, length }: { value: string; length: number }) {
    return (
        <div className="flex gap-2">
            <span className="sr-only" aria-live="polite">
                {value.length} of {length} digits entered
            </span>
            {Array.from({ length }).map((_, i) => (
                <div
                    key={i}
                    aria-hidden
                    data-current={i === value.length || undefined}
                    className="flex h-touch w-11 items-center justify-center rounded-ctl border border-line-2 bg-field font-mono text-title font-semibold data-current:border-accent"
                >
                    {value[i] ?? ''}
                </div>
            ))}
        </div>
    );
}
