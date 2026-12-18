import { ArrowUpRightIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import { createLink } from '@tanstack/react-router';
import type { ComponentProps } from 'react';

/**
 * A link that opens in a new tab (decision 83). Use it when someone leaves an area to look at
 * something elsewhere while keeping their place: from Operations into Studio (Open project,
 * Open slide, Preview slide, Edit in Studio), Gallery, wall, controller and dev pages opened from
 * Studio or Operations, release previews, external pages (documentation, Git host, notices, mail)
 * and files the browser shows. Moving within an area (project menu, Studio bar, Slides / Split /
 * Source, breadcrumbs, the Operations side menu) stays in the same tab, and room devices (the
 * Gallery device, the controller page, wall screens) never open tabs.
 *
 * It is a real link, so ⌘-click and the browser's own menu work; a small ↗ shows it, and screen
 * readers hear "opens in a new tab". `NewTabAnchor` takes a plain `href` (external pages, mail,
 * server files); `NewTabLink` takes a route like `Link`.
 */
export function NewTabAnchor({
    children,
    className,
    'aria-label': label,
    ref,
    target: _target,
    ...props
}: Omit<ComponentProps<'a'>, 'rel'>) {
    return (
        <a
            ref={ref}
            {...props}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={label ? label + ' (opens in a new tab)' : undefined}
            // Relative, so the hidden note stays inside the link and its scroll box.
            className={cn('relative inline-flex items-center gap-1', className)}
        >
            {children}
            <ArrowUpRightIcon className="size-3 shrink-0" weight="bold" aria-hidden />
            {label ? null : <span className="sr-only"> (opens in a new tab)</span>}
        </a>
    );
}

const RouteLink = createLink(NewTabAnchor);

// The router must see the target too, or it would handle the click in this tab.
export const NewTabLink = ((props: ComponentProps<typeof RouteLink>) => (
    <RouteLink {...props} target="_blank" />
)) as typeof RouteLink;
