/** An Activity event as the log lists it. */
export type ActivityEvent = {
    id: string;
    action?: string | null;
    outcome?: string | null;
    resourceType?: string | null;
    resourceId?: string | null;
    actorId?: string | null;
    reasonCode?: string | null;
    executionContext?: { operation?: string | null } | null;
    changes?: unknown;
};

function deviceKind(changes: unknown): string {
    if (!changes || typeof changes !== 'object') return '';
    const kind = (changes as { kind?: unknown }).kind;
    return kind === 'wall' || kind === 'gallery' || kind === 'controller' ? kind : '';
}

function signature(event: ActivityEvent) {
    const kind = event.resourceType === 'device' ? deviceKind(event.changes) : '';
    // Heartbeats from many devices are one kind of event; everything else repeats per resource.
    if (event.action === 'DEVICE_SEEN' && event.outcome === 'success')
        return [event.action, event.outcome, 'device', event.executionContext?.operation, kind];
    return [
        event.action,
        event.outcome,
        event.resourceType,
        event.resourceId,
        event.actorId,
        event.reasonCode,
        event.executionContext?.operation,
        kind
    ];
}

/**
 * Consecutive repeats of one event, whatever their outcome, make one row with a count, so a burst
 * of failures (map tiles, say) cannot bury what people did (flow review 50).
 */
export function groupActivity<T extends ActivityEvent>(events: T[]) {
    const groups: Array<{ id: string; events: T[] }> = [];
    let last = '';
    for (const event of events) {
        const key = signature(event)
            .map((part) => part ?? '')
            .join('|');
        const previous = groups.at(-1);
        if (previous && key === last) previous.events.push(event);
        else groups.push({ id: event.id + ':' + key, events: [event] });
        last = key;
    }
    return groups;
}

/** Who acted, in plain words: an address, a device or the public, not a typed identifier. */
export function activityActor(actorId: string) {
    const [kind, ...rest] = actorId.split(':');
    const id = rest.join(':');
    if (kind === 'user' && id) return id;
    if (kind === 'device' && id) return 'Device ' + id.slice(0, 8);
    if (kind === 'portal' && id) return 'Controller on ' + id;
    if (actorId === 'guest') return 'Visitor';
    return actorId;
}
