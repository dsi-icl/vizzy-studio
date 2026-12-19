import { describe, expect, test } from 'bun:test';

import { runtimeFor } from '../../src/server/workspace/deploymentOverview';

const report = {
    stages: [{ id: 'gallery', primary: true }],
    walls: [{ id: 'w1', commit: 'c1' }],
    revisions: [{ commit: 'c1', problem: null }],
    services: [
        {
            name: 'tiles',
            status: 'Running',
            run: { workerNode: 'gateway-1', generation: 7 },
            standby: { node: 'gateway-2', sequence: 41 }
        }
    ],
    recent: [{ id: 'p:service:tiles' }],
    current: [{ id: 'p:service:tiles' }],
    events: [{ message: 'started' }],
    canControl: true
};

describe('the runtime report (decision 60)', () => {
    test('administrators receive the full report', () => {
        expect(runtimeFor(report, true)).toBe(report);
    });
    test('everyone else receives the overview, without runs, leases, logs or standby', () => {
        expect(runtimeFor(report, false)).toEqual({
            stages: report.stages,
            walls: report.walls,
            revisions: report.revisions,
            services: [{ name: 'tiles', status: 'Running' }]
        });
    });
});
