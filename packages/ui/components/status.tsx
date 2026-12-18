import {
    CheckIcon,
    InfoIcon,
    WarningCircleIcon,
    WarningIcon,
    type Icon
} from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/**
 * A state in words (prototype `VK.state`): "Processing", "Offline", "LIVE". Healthy states stay
 * neutral; `warn` and `err` are bold and coloured; `signal` is for LIVE only; `accent` marks the
 * current selection. Status colour always comes with an icon and a word.
 *
 *   <Status tone="warn" icon={ClockIcon}>Waiting for capacity</Status>
 */
const statusTones = {
    neutral: 'text-text-2',
    warn: 'font-semibold text-warn',
    err: 'font-semibold text-err',
    ok: 'text-ok',
    signal: 'font-semibold text-signal',
    accent: 'text-accent-text'
} as const;

function Status({
    tone = 'neutral',
    icon: IconComponent,
    className,
    children,
    ...props
}: React.ComponentProps<'span'> & { tone?: keyof typeof statusTones; icon?: Icon }) {
    return (
        <span
            data-slot="status"
            data-tone={tone}
            className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap',
                statusTones[tone],
                className
            )}
            {...props}
        >
            {IconComponent ? <IconComponent className="size-4 shrink-0" aria-hidden /> : null}
            {children}
        </span>
    );
}

/**
 * A severity (prototype `VK.sev`): always an icon and a word. The word defaults to Error,
 * Warning, For review or Resolved.
 */
const severities = {
    error: { icon: WarningCircleIcon, word: 'Error', className: 'text-err' },
    warn: { icon: WarningIcon, word: 'Warning', className: 'text-warn' },
    info: { icon: InfoIcon, word: 'For review', className: 'text-text-2' },
    ok: { icon: CheckIcon, word: 'Resolved', className: 'text-text-2' }
} as const;

function Severity({
    level,
    className,
    children,
    ...props
}: React.ComponentProps<'span'> & { level: keyof typeof severities }) {
    const { icon: IconComponent, word, className: tone } = severities[level];
    return (
        <span
            data-slot="severity"
            data-level={level}
            className={cn(
                'inline-flex items-center gap-1.5 font-semibold whitespace-nowrap',
                tone,
                className
            )}
            {...props}
        >
            <IconComponent className="size-4 shrink-0" aria-hidden />
            {children ?? word}
        </span>
    );
}

export { Severity, Status };
