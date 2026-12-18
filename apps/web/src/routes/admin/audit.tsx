import { ArrowClockwiseIcon, ProhibitIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Badge } from '@repo/ui/components/badge';
import { Button } from '@repo/ui/components/button';
import { DateDisplay } from '@repo/ui/components/date-display';
import { Field } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { PageHead } from '@repo/ui/components/page-head';
import { Status } from '@repo/ui/components/status';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQueryClient, useSuspenseInfiniteQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useDeferredValue } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { EmptyList, Notice } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
import { FilterSelect } from '~/components/ResourceTable';
import {
    adminAuditsInfiniteQueryOptions,
    adminProjectsQueryOptions,
    type AdminAuditFilters
} from '~/server/admin.queries';

type Resource = Exclude<(typeof RESOURCE_FILTERS)[number]['value'], 'all'>;
export const Route = createFileRoute('/admin/audit')({
    validateSearch: (q: Record<string, unknown>): { resource?: Resource } => ({
        resource: RESOURCE_FILTERS.some((r) => r.value !== 'all' && r.value === q.resource)
            ? (q.resource as Resource)
            : undefined
    }),
    loader: async ({ context: { queryClient } }) => {
        await Promise.all([
            queryClient.ensureQueryData(adminProjectsQueryOptions()),
            queryClient.ensureInfiniteQueryData(
                adminAuditsInfiniteQueryOptions({ outcomes: NON_SUCCESS_AUDIT_OUTCOMES })
            )
        ]);
    },
    component: AdminAudits,
    head: () => ({
        meta: [{ title: 'Audit · Operations · Vizzy' }]
    })
});

const OUTCOME_FILTERS = [
    { value: 'non_success', label: 'Problems only' },
    { value: 'all', label: 'All outcomes' },
    { value: 'success', label: 'Success' },
    { value: 'denied', label: 'Denied' },
    { value: 'failure', label: 'Failure' },
    { value: 'error', label: 'Error' }
] as const;
const ALL_AUDIT_OUTCOMES: Array<'success' | 'denied' | 'failure' | 'error'> = [
    'success',
    'denied',
    'failure',
    'error'
];
const NON_SUCCESS_AUDIT_OUTCOMES: Array<'denied' | 'failure' | 'error'> = [
    'denied',
    'failure',
    'error'
];

const RESOURCE_FILTERS = [
    { value: 'all', label: 'All resources' },
    { value: 'project', label: 'Project' },
    { value: 'commit', label: 'Commit' },
    { value: 'asset', label: 'Asset' },
    { value: 'upload_token', label: 'Upload token' },
    { value: 'user', label: 'User' },
    { value: 'device', label: 'Device' },
    { value: 'wall', label: 'Wall' },
    { value: 'signage_slideshow', label: 'Signage loop' },
    { value: 'bootstrap', label: 'Bootstrap' },
    { value: 'config', label: 'Settings' },
    { value: 'smtp', label: 'Mail' }
] as const;

function Outcome({ outcome }: { outcome: string | null | undefined }) {
    if (outcome === 'denied')
        return (
            <Status tone="warn" icon={ProhibitIcon}>
                Denied
            </Status>
        );
    if (outcome === 'failure' || outcome === 'error')
        return (
            <Status tone="err" icon={WarningCircleIcon}>
                {outcome === 'error' ? 'Error' : 'Failure'}
            </Status>
        );
    return <Status>{labelize(outcome)}</Status>;
}

function labelize(raw: string | null | undefined): string {
    if (!raw) return 'Unknown';
    return raw
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function deviceKindFromChanges(changes: unknown): 'wall' | 'gallery' | 'controller' | null {
    if (!changes || typeof changes !== 'object') return null;
    const kind = (changes as { kind?: unknown }).kind;
    if (kind === 'wall' || kind === 'gallery' || kind === 'controller') return kind;
    return null;
}

function hasPayload(event: {
    changes?: unknown;
    error?: string | null;
    authContext?: unknown;
    executionContext?: unknown;
}): boolean {
    return Boolean(event.changes || event.error || event.authContext || event.executionContext);
}

function eventCollapseSignature(event: {
    action?: string | null;
    outcome?: string | null;
    resourceType?: string | null;
    resourceId?: string | null;
    actorId?: string | null;
    reasonCode?: string | null;
    executionContext?: { operation?: string | null } | null;
    changes?: unknown;
}) {
    const deviceKind =
        event.resourceType === 'device' ? deviceKindFromChanges(event.changes) : null;
    if (event.action === 'DEVICE_SEEN' && event.outcome === 'success') {
        return [
            event.action,
            event.outcome,
            event.resourceType ?? 'device',
            event.executionContext?.operation ?? '',
            deviceKind ?? ''
        ].join('|');
    }
    return [
        event.action ?? '',
        event.outcome ?? '',
        event.resourceType ?? '',
        event.resourceId ?? '',
        event.actorId ?? '',
        event.reasonCode ?? '',
        event.executionContext?.operation ?? '',
        deviceKind ?? ''
    ].join('|');
}

function AdminAudits() {
    const queryClient = useQueryClient();
    const { resource } = Route.useSearch();
    const [filtersOpen, setFiltersOpen] = useAdminState('audit:filters', false);
    const [outcomeFilter, setOutcomeFilter] = useAdminState<
        (typeof OUTCOME_FILTERS)[number]['value']
    >('audit:OUTCOME_FILTERS', 'non_success');
    const [resourceFilter, setResourceFilter] = useAdminState<
        (typeof RESOURCE_FILTERS)[number]['value']
    >('audit:RESOURCE_FILTERS:' + (resource ?? ''), resource ?? 'all');
    const [projectIdInput, setProjectIdInput] = useAdminState('audit:projectIdInput', '');
    const [actorIdInput, setActorIdInput] = useAdminState('audit:actorIdInput', '');
    const [operationInput, setOperationInput] = useAdminState('audit:operationInput', '');
    const [reasonCodeInput, setReasonCodeInput] = useAdminState('audit:reasonCodeInput', '');

    const filters = useMemo<AdminAuditFilters>(
        () => ({
            outcomes:
                outcomeFilter === 'all'
                    ? ALL_AUDIT_OUTCOMES
                    : outcomeFilter === 'non_success'
                      ? NON_SUCCESS_AUDIT_OUTCOMES
                      : [outcomeFilter],
            resourceTypes: resourceFilter === 'all' ? undefined : [resourceFilter],
            projectId: projectIdInput.trim() || undefined,
            actorId: actorIdInput.trim() || undefined,
            operation: operationInput.trim() || undefined,
            reasonCode: reasonCodeInput.trim() || undefined
        }),
        [
            actorIdInput,
            operationInput,
            outcomeFilter,
            projectIdInput,
            reasonCodeInput,
            resourceFilter
        ]
    );

    const [paced] = useDebouncedValue(filters, { wait: 220 });
    const deferred = useDeferredValue(paced);
    const queryOptions = useMemo(() => adminAuditsInfiniteQueryOptions(deferred), [deferred]);
    const {
        data,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
        isFetchNextPageError,
        isRefetchError,
        refetch
    } = useSuspenseInfiniteQuery(queryOptions);

    const items = useMemo(() => data.pages.flatMap((page) => page.items), [data.pages]);
    const { data: adminProjects } = useSuspenseQuery(adminProjectsQueryOptions());
    const projectNamesById = useMemo(() => {
        const map = new Map<string, string>();
        adminProjects.forEach((project) => {
            map.set(project.id, project.name);
        });
        return map;
    }, [adminProjects]);
    const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(new Set());
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    const groupedItems = useMemo(() => {
        const groups: Array<{
            id: string;
            events: typeof items;
            signature: string;
        }> = [];
        for (const event of items) {
            const signature = eventCollapseSignature(event);
            const previous = groups[groups.length - 1];
            if (previous && previous.signature === signature && event.outcome === 'success') {
                previous.events.push(event);
                continue;
            }
            groups.push({
                id: `${event.id}:${signature}`,
                events: [event],
                signature
            });
        }
        return groups;
    }, [items]);

    useEffect(() => {
        const node = sentinelRef.current;
        if (!node) return;
        const observer = new IntersectionObserver(
            (entries) => {
                const first = entries[0];
                if (!first?.isIntersecting) return;
                if (!hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
                void fetchNextPage();
            },
            { rootMargin: '300px 0px' }
        );
        observer.observe(node);
        return () => observer.disconnect();
    }, [fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError]);

    const field = (id: string, label: string, value: string, set: (v: string) => void) => (
        <Field id={'audit-' + id} label={label}>
            <Input
                id={'audit-' + id}
                value={value}
                onChange={(e) => set(e.currentTarget.value)}
                autoComplete="off"
                spellCheck={false}
            />
        </Field>
    );
    const narrowed =
        outcomeFilter !== 'non_success' ||
        resourceFilter !== 'all' ||
        !!(projectIdInput || actorIdInput || operationInput || reasonCodeInput);

    return (
        <>
            <PageHead
                title="Audit"
                description="Every recorded action, newest first. Repeated successes are grouped."
                actions={
                    <Button
                        variant="outline"
                        onClick={() =>
                            void queryClient.resetQueries({ queryKey: queryOptions.queryKey })
                        }
                    >
                        <ArrowClockwiseIcon /> Refresh
                    </Button>
                }
            />
            <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <FilterSelect
                        label="Outcome"
                        all="Problems only"
                        value={outcomeFilter === 'non_success' ? '' : outcomeFilter}
                        options={OUTCOME_FILTERS.filter((o) => o.value !== 'non_success').map(
                            (o) => [o.value, o.label] as const
                        )}
                        onChange={(v) =>
                            setOutcomeFilter(
                                (v || 'non_success') as (typeof OUTCOME_FILTERS)[number]['value']
                            )
                        }
                    />
                    <FilterSelect
                        label="Resource"
                        all="All resources"
                        value={resourceFilter === 'all' ? '' : resourceFilter}
                        options={RESOURCE_FILTERS.filter((o) => o.value !== 'all').map(
                            (o) => [o.value, o.label] as const
                        )}
                        onChange={(v) =>
                            setResourceFilter(
                                (v || 'all') as (typeof RESOURCE_FILTERS)[number]['value']
                            )
                        }
                    />
                    <Button
                        variant="outline"
                        aria-expanded={filtersOpen}
                        onClick={() => setFiltersOpen((prev) => !prev)}
                    >
                        {filtersOpen ? 'Hide filters' : 'Show filters'}
                    </Button>
                    {narrowed && (
                        <Button
                            variant="ghost"
                            onClick={() => {
                                setOutcomeFilter('non_success');
                                setResourceFilter('all');
                                setProjectIdInput('');
                                setActorIdInput('');
                                setOperationInput('');
                                setReasonCodeInput('');
                            }}
                        >
                            Reset
                        </Button>
                    )}
                    <span className="grow" />
                    <output className="text-ui text-text-2" aria-live="polite">
                        {filters !== deferred
                            ? 'Updating…'
                            : items.length +
                              (items.length === 1 ? ' event' : ' events') +
                              ' loaded'}
                    </output>
                </div>
                {filtersOpen && (
                    <div className="grid grid-cols-1 gap-4 rounded-box border border-line p-4 md:grid-cols-2 xl:grid-cols-4">
                        {field('project', 'Project ID', projectIdInput, setProjectIdInput)}
                        {field('actor', 'Person (email or ID)', actorIdInput, setActorIdInput)}
                        {field('operation', 'Operation', operationInput, setOperationInput)}
                        {field('reason', 'Reason code', reasonCodeInput, setReasonCodeInput)}
                    </div>
                )}
            </div>

            {isRefetchError && (
                <Notice state="delayed" retry={() => void refetch()}>
                    The audit feed could not refresh. Showing the last available events.
                </Notice>
            )}
            {!items.length && !isRefetchError && (
                <EmptyList title="No matching events">
                    {outcomeFilter === 'non_success'
                        ? 'No problems recorded. Choose All outcomes to see everything.'
                        : 'Try a different outcome or reset the filters.'}
                </EmptyList>
            )}

            <ol
                hidden={!groupedItems.length}
                className="flex flex-col divide-y divide-line rounded-box border border-line"
            >
                {groupedItems.map((group) => {
                    const event = group.events[0];
                    const deviceKind =
                        event.resourceType === 'device'
                            ? deviceKindFromChanges(event.changes)
                            : null;
                    const isCollapsedGroup = event.outcome === 'success' && group.events.length > 1;
                    const isExpanded = expandedGroupIds.has(group.id);
                    const project = event.projectId
                        ? projectNamesById.get(event.projectId)
                        : undefined;
                    return (
                        <li key={group.id} className="flex flex-col gap-2 px-4 py-3 select-text">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="font-medium">{labelize(event.action)}</span>
                                <Outcome outcome={event.outcome} />
                                {event.resourceType && (
                                    <Badge variant="outline">{labelize(event.resourceType)}</Badge>
                                )}
                                {deviceKind && (
                                    <Badge variant="outline">{labelize(deviceKind)}</Badge>
                                )}
                                {isCollapsedGroup && (
                                    <Badge variant="mono">×{group.events.length}</Badge>
                                )}
                                <DateDisplay
                                    value={event.createdAt}
                                    className="ml-auto text-ui text-text-2"
                                />
                            </div>

                            <dl className="grid grid-cols-1 gap-x-6 gap-y-0.5 text-ui text-text-2 md:grid-cols-2 [&_dd]:min-w-0 [&_dd]:wrap-anywhere [&_dd]:text-text [&>div]:flex [&>div]:gap-1.5">
                                {event.actorId && (
                                    <div>
                                        <dt>Person</dt>
                                        <dd>{event.actorId}</dd>
                                    </div>
                                )}
                                {event.projectId && (
                                    <div>
                                        <dt>Project</dt>
                                        <dd>
                                            {project ?? 'Unknown project'}{' '}
                                            <span className="font-mono text-text-3">
                                                {event.projectId}
                                            </span>
                                        </dd>
                                    </div>
                                )}
                                {(
                                    [
                                        ['Operation', event.executionContext?.operation],
                                        ['Method', event.executionContext?.method],
                                        ['Path', event.executionContext?.path],
                                        ['Request', event.executionContext?.requestId],
                                        ['Peer', event.executionContext?.peerId],
                                        [
                                            'Reason',
                                            event.reasonCode ? labelize(event.reasonCode) : null
                                        ],
                                        ['Surface', event.executionContext?.surface],
                                        ['Build', event.buildCommitSha]
                                    ] as const
                                ).map(
                                    ([term, value]) =>
                                        value && (
                                            <div key={term}>
                                                <dt>{term}</dt>
                                                <dd className="font-mono">{value}</dd>
                                            </div>
                                        )
                                )}
                            </dl>

                            {hasPayload(event) && (
                                <details>
                                    <summary className="cursor-pointer text-ui text-text-2 hover:text-text">
                                        View payload
                                    </summary>
                                    <pre className="mt-2 max-h-56 max-w-full overflow-auto rounded-ctl bg-hover p-3 font-mono text-xs break-words whitespace-pre-wrap select-text">
                                        {JSON.stringify(
                                            {
                                                changes: event.changes ?? null,
                                                error: event.error ?? null,
                                                authContext: event.authContext ?? null,
                                                executionContext: event.executionContext ?? null,
                                                buildCommitSha: event.buildCommitSha ?? null
                                            },
                                            null,
                                            2
                                        )}
                                    </pre>
                                </details>
                            )}
                            {isCollapsedGroup && (
                                <div className="border-t border-line pt-2 text-ui text-text-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <span>{group.events.length - 1} more of the same</span>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() =>
                                                setExpandedGroupIds((prev) => {
                                                    const next = new Set(prev);
                                                    if (next.has(group.id)) {
                                                        next.delete(group.id);
                                                    } else {
                                                        next.add(group.id);
                                                    }
                                                    return next;
                                                })
                                            }
                                        >
                                            {isExpanded ? 'Hide repeats' : 'Show repeats'}
                                        </Button>
                                    </div>
                                    {isExpanded && (
                                        <div className="mt-2 flex flex-col gap-1">
                                            {group.events.slice(1).map((repeatEvent) => (
                                                <div
                                                    key={repeatEvent.id}
                                                    className="rounded-ctl border border-line px-3 py-2"
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="truncate">
                                                            {repeatEvent.actorId ??
                                                                'Unknown person'}
                                                        </span>
                                                        <DateDisplay
                                                            value={repeatEvent.createdAt}
                                                            className="text-xs text-text-2"
                                                        />
                                                    </div>
                                                    {(repeatEvent.executionContext?.operation ||
                                                        repeatEvent.reasonCode) && (
                                                        <p className="mt-1 text-xs text-text-2">
                                                            {repeatEvent.executionContext?.operation
                                                                ? `Operation: ${repeatEvent.executionContext.operation}`
                                                                : ''}
                                                            {repeatEvent.reasonCode
                                                                ? `${repeatEvent.executionContext?.operation ? ' · ' : ''}Reason: ${labelize(repeatEvent.reasonCode)}`
                                                                : ''}
                                                        </p>
                                                    )}
                                                    {(repeatEvent.changes || repeatEvent.error) && (
                                                        <details className="mt-1">
                                                            <summary className="cursor-pointer text-xs text-text-2">
                                                                View payload
                                                            </summary>
                                                            <pre className="mt-1 max-h-32 max-w-full overflow-auto rounded-ctl bg-hover p-2 font-mono text-xs break-words whitespace-pre-wrap select-text">
                                                                {JSON.stringify(
                                                                    {
                                                                        changes:
                                                                            repeatEvent.changes ??
                                                                            null,
                                                                        error:
                                                                            repeatEvent.error ??
                                                                            null
                                                                    },
                                                                    null,
                                                                    2
                                                                )}
                                                            </pre>
                                                        </details>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </li>
                    );
                })}
            </ol>

            <div ref={sentinelRef} className="h-4" />
            {isFetchNextPageError ? (
                <Notice state="error" retry={() => void fetchNextPage()}>
                    Could not load older events.
                </Notice>
            ) : (
                items.length > 0 && (
                    <div className="pb-6 text-center text-ui text-text-2">
                        {isFetchingNextPage
                            ? 'Loading more events…'
                            : hasNextPage
                              ? 'Scroll for more'
                              : 'End of audit stream'}
                    </div>
                )
            )}
        </>
    );
}
