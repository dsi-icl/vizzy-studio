import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';

import { renderToStaticMarkup } from 'react-dom/server';

import { Leases, ServiceDetails } from '../../src/components/RunDetails';
import { deploymentOverview } from '../../src/server/workspace/deploymentOverview';
import { routing } from '../../src/server/workspace/routing';
import type { Release } from '../../src/server/workspace/runs';
import { services } from '../../src/server/workspace/services';

const release = {
    _id: 'a'.repeat(24),
    services: { tiles: { mode: 'always', version: 3, warm: true } }
} as unknown as Release;
const run = {
    id: 'p:service:tiles',
    source: 'f00dfeedc0ffee1234',
    release: release._id,
    ready: true,
    generation: 7,
    active: true,
    workerNode: 'gateway-1',
    expires: Date.UTC(2026, 11, 19, 15, 5),
    pending: 2,
    error: false,
    due: null,
    updated: Date.UTC(2026, 11, 19, 15, 0),
    durationMs: 12,
    failures: 1,
    lastFailure: 'Input truncated',
    failedAt: Date.UTC(2026, 11, 19, 14, 0),
    recoveries: 4,
    resumed: null
};
const standby = spyOn(routing, 'standby').mockImplementation(() => ({
    node: 'gateway-2',
    sequence: 41
}));
afterEach(() => standby.mockClear());
afterAll(() => standby.mockRestore());

const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('Run service details (OPS-P-170)', () => {
    test('the warm standby reaches administrators only', () => {
        // Run's report is served to administrators only (decision 60); Overview and Versions
        // read the overview, which leaves the standby out.
        const [service] = services('p', release, 0, [run]);
        expect(service!.standby).toEqual({ node: 'gateway-2', sequence: 41 });
        expect(standby).toHaveBeenCalledWith('p:service:tiles', release._id);
        const overview = deploymentOverview({
            stages: [],
            walls: [],
            revisions: [],
            media: null,
            services: [service!],
            recent: []
        });
        expect(overview.services).toEqual([{ name: 'tiles', status: 'Running' }]);
    });
    test('owner node, generation, recoveries, pending, checkpoint and standby', () => {
        const [service] = services('p', release, 0, [run]);
        const shown = text(renderToStaticMarkup(<ServiceDetails service={service!} />));
        for (const fact of [
            'On gateway-1',
            'Generation 7',
            '4 recoveries',
            '2 pending',
            'from f00dfeedc0, contract 3',
            'Warm standby on gateway-2, checkpoint 41'
        ])
            expect(shown).toContain(fact);
        const cold = text(
            renderToStaticMarkup(<ServiceDetails service={{ ...service!, standby: null }} />)
        );
        expect(cold).toContain('No recent standby acknowledgement');
    });
});

describe('Run leases table (OPS-P-177)', () => {
    test('each lease with its holder, checkpoint, resumes and last failure', () => {
        const html = renderToStaticMarkup(<Leases runs={[run]} />);
        for (const header of [
            'Release and service',
            'Lease',
            'Last checkpoint',
            'Resumes',
            'Last failure'
        ])
            expect(html).toContain('>' + header + '</th>');
        const shown = text(html);
        for (const fact of [
            'p:service:tiles',
            'generation 7',
            'Lease on gateway-1 until',
            '2 pending',
            '12 ms',
            'Input truncated',
            '(1 in all)'
        ])
            expect(shown).toContain(fact);
        expect(text(renderToStaticMarkup(<Leases runs={[]} />))).toBe('No leases recorded yet.');
    });
});
