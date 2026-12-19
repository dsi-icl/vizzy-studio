'use client';

import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { WarningCircleIcon, WarningIcon, type Icon } from '@phosphor-icons/react';
import { useMediaQuery } from '@repo/ui/hooks/use-media-query';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/**
 * Side rail (prototype `.siderail`): the Studio project menu and the Operations navigation.
 * 232 px with icons and labels; `compact` shows icons only with tooltips, at one fixed width, so
 * the work area does not shift between editing modes (decision 58). Open and compact share the
 * padding, icon box and row height, so icons stay exactly in place and only the labels go:
 * compact width = padding + item padding + icon + item padding + padding (64 px). Below 1024 px it is always
 * compact; below 768 px it becomes a horizontal strip above the page (labels, no icons, unless
 * compact).
 *
 * Items render links: pass the router link as `render`. The current item is marked by
 * `aria-current="page"`, which TanStack Router's Link sets when active.
 *
 *   <SideRail label="Project" compact={editing}>
 *       <SideRailItem icon={EyeIcon} label="Overview" render={<Link to="..." />} />
 *       <SideRailItem icon={FolderIcon} label="Media" attention={{ count: 2, tone: 'err' }} ... />
 *       <SideRailItem icon={MonitorIcon} label="Facility" attention={{ failed: 'Could not check' }} ... />
 *   </SideRail>
 */
const RailCompact = React.createContext(false);

function SideRail({
    label,
    compact = false,
    className,
    children
}: {
    label: string;
    compact?: boolean;
    className?: string;
    children: React.ReactNode;
}) {
    const narrow = useMediaQuery('(max-width: 1023px)');
    const strip = useMediaQuery('(max-width: 767px)');
    const iconsOnly = strip ? compact : compact || narrow;
    return (
        <nav
            data-slot="side-rail"
            aria-label={label}
            data-compact={iconsOnly || undefined}
            data-strip={strip || undefined}
            className={cn(
                // The same padding open and compact: icons keep their place, only labels go.
                'group/rail flex w-rail shrink-0 flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-r border-line bg-panel px-3 py-6',
                'data-compact:w-rail-compact',
                'data-strip:w-auto data-strip:flex-row data-strip:gap-1 data-strip:overflow-x-auto data-strip:border-r-0 data-strip:border-b data-strip:px-4 data-strip:py-2',
                className
            )}
        >
            <RailCompact value={iconsOnly}>{children}</RailCompact>
        </nav>
    );
}

/** A count of items that need attention, or a check that failed, named by `failed`. */
type Attention = { count: number; tone: 'warn' | 'err' } | { failed: string };
const attentionName = (attention: Attention) =>
    'failed' in attention ? attention.failed : `${attention.count} need attention`;

function AttentionCount(attention: Attention) {
    const tone = 'failed' in attention ? 'err' : attention.tone;
    const IconComponent = tone === 'err' ? WarningCircleIcon : WarningIcon;
    return (
        <span
            className={cn(
                'inline-flex shrink-0 items-center gap-1.5 font-medium',
                tone === 'err' ? 'text-err' : 'text-warn',
                'group-data-compact/rail:absolute group-data-compact/rail:top-0.5 group-data-compact/rail:right-0'
            )}
            role="img"
            aria-label={attentionName(attention)}
        >
            <IconComponent className="size-3.5" aria-hidden />
            {'failed' in attention ? null : (
                <span className="group-data-compact/rail:hidden" aria-hidden>
                    {attention.count}
                </span>
            )}
        </span>
    );
}

function SideRailItem({
    icon: IconComponent,
    label,
    attention,
    render,
    className,
    ...props
}: useRender.ComponentProps<'a'> & {
    icon: Icon;
    label: string;
    attention?: Attention;
}) {
    const compact = React.use(RailCompact);
    const item = useRender({
        defaultTagName: 'a',
        render,
        props: mergeProps<'a'>(
            {
                className: cn(
                    'relative flex h-9 w-full shrink-0 items-center gap-2.5 rounded-ctl px-3 font-medium text-text-2 transition-colors hover:bg-hover hover:text-text aria-[current=page]:bg-press aria-[current=page]:text-text touch-only:min-h-touch',
                    'group-data-strip/rail:w-auto group-data-strip/rail:px-3 group-data-compact/rail:group-data-strip/rail:w-11 group-data-compact/rail:group-data-strip/rail:justify-center group-data-compact/rail:group-data-strip/rail:px-0',
                    className
                ),
                'aria-label': compact
                    ? `${label}${attention ? `, ${attentionName(attention)}` : ''}`
                    : undefined,
                children: (
                    <>
                        <IconComponent
                            className="size-4 shrink-0 text-text-2 group-data-strip/rail:hidden group-data-compact/rail:group-data-strip/rail:block"
                            aria-hidden
                        />
                        <span className="min-w-0 flex-1 truncate group-data-compact/rail:hidden">
                            {label}
                        </span>
                        {attention && ('failed' in attention || attention.count > 0) ? (
                            <AttentionCount {...attention} />
                        ) : null}
                    </>
                )
            },
            props
        )
    });
    if (!compact) return item;
    return (
        <Tooltip>
            <TooltipTrigger render={item} />
            <TooltipContent side="right">{label}</TooltipContent>
        </Tooltip>
    );
}

/**
 * A sub-item under the current group (Operations sections). Hidden when the rail is compact.
 */
function SideRailSubItem({ render, className, ...props }: useRender.ComponentProps<'a'>) {
    return useRender({
        defaultTagName: 'a',
        render,
        props: mergeProps<'a'>(
            {
                className: cn(
                    'flex h-8 w-full shrink-0 items-center rounded-ctl pr-3 pl-9.5 text-text-2 transition-colors group-data-compact/rail:hidden group-data-strip/rail:hidden hover:bg-hover hover:text-text aria-[current=page]:rounded-l-none aria-[current=page]:bg-transparent aria-[current=page]:font-medium aria-[current=page]:text-text aria-[current=page]:shadow-[inset_2px_0_0_var(--accent)] touch-only:min-h-touch',
                    className
                )
            },
            props
        )
    });
}

/** Space between groups of items. */
function SideRailGap() {
    return <span aria-hidden className="h-3 shrink-0 group-data-strip/rail:hidden" />;
}

export { SideRail, SideRailGap, SideRailItem, SideRailSubItem };
