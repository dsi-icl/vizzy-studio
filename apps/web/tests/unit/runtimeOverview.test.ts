import { describe, expect, test } from 'bun:test';

import { deploymentOverview } from '../../src/server/workspace/deploymentOverview';

const report = {
    stages: [{ id: 'gallery', primary: true }],
    walls: [{ id: 'w1', commit: 'c1' }],
    revisions: [{ commit: 'c1', problem: null }],
    media: { processing: 1, queued: 2, indexing: 0, retry: 0, failed: 3 },
    services: [
        {
            name: 'tiles',
            status: 'Running',
            run: { workerNode: 'gateway-1', generation: 7 },
            standby: { node: 'gateway-2', sequence: 41 }
        }
    ],
    recent: [
        {
            id: 'p:task:Probe',
            progress: 100,
            pending: 0,
            active: false,
            workerNode: 'gateway-1',
            generation: 'g7',
            sequence: 12
        }
    ],
    current: [{ id: 'p:service:tiles' }],
    events: [{ message: 'started' }],
    canControl: true
};

describe('the runtime report (decision 60)', () => {
    test('editors receive the overview, without current runs, owners, logs or standby', () => {
        expect(deploymentOverview(report)).toEqual({
            stages: report.stages,
            walls: report.walls,
            revisions: report.revisions,
            // The project's own upload processing counts, which editors watch.
            media: report.media,
            services: [{ name: 'tiles', status: 'Running' }],
            // Recent activity stays, without the owning gateway or lease generation.
            recent: [{ id: 'p:task:Probe', progress: 100, pending: 0, active: false }]
        });
    });
});
