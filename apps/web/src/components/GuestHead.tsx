import { Logo } from '@repo/ui/components/logo';
import { Link } from '@tanstack/react-router';
import { motion } from 'motion/react';

/*
 * Pieces shared by the sign-in and first-run screens: the heading, the sliding step panel and the
 * code field.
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

/**
 * The sign-in code: one labelled text field drawn as six boxes. Typing, pasting and one-time-code
 * autofill all go through the field; the next box is outlined.
 */
export function CodeInput({
    value,
    onChange,
    length,
    disabled
}: {
    value: string;
    onChange: (value: string) => void;
    length: number;
    disabled?: boolean;
}) {
    return (
        <div className="relative flex gap-2">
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
            <input
                aria-label="Sign-in code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={length}
                autoFocus
                disabled={disabled}
                value={value}
                onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, length))}
                className="absolute inset-0 size-full cursor-text bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent"
            />
        </div>
    );
}
