import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/**
 * Page header (prototype `VK.pageHead`): one display title, one quiet sentence, and the page's
 * one primary action on the right. Stacks below 768 px.
 */
function PageHead({
    title,
    description,
    actions,
    className
}: {
    title: React.ReactNode;
    description?: React.ReactNode;
    actions?: React.ReactNode;
    className?: string;
}) {
    return (
        <header
            data-slot="page-head"
            className={cn(
                'flex items-end justify-between gap-8 max-md:flex-col max-md:items-start max-md:gap-4',
                className
            )}
        >
            <div className="min-w-0">
                <h1 className="text-display font-semibold max-md:text-title">{title}</h1>
                {description ? <p className="mt-1.5 text-body text-text-2">{description}</p> : null}
            </div>
            {actions ? <div className="flex shrink-0 items-center gap-3">{actions}</div> : null}
        </header>
    );
}

/** Section header (prototype `VK.sectionHead`): a 15 px title with an aside (a link or count). */
function SectionHead({
    title,
    id,
    aside,
    className
}: {
    title: React.ReactNode;
    id?: string;
    aside?: React.ReactNode;
    className?: string;
}) {
    return (
        <div
            data-slot="section-head"
            className={cn('mb-2 flex items-baseline justify-between gap-4', className)}
        >
            <h2 id={id} className="text-body font-semibold">
                {title}
            </h2>
            {aside ? <div className="text-text-2">{aside}</div> : null}
        </div>
    );
}

export { PageHead, SectionHead };
