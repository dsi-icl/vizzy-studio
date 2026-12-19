import { PageHead } from '@repo/ui/components/page-head';
import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';

import { Metric, bytes } from '~/components/operations/parts';
import { ProjectReport, reportQuery } from '~/components/operations/Report';

// Both reports arrive with the page, so its tiles and table are never blank while it hydrates.
const reports = (account: unknown[]) => [
    reportQuery(account, { section: 'health', group: 'project', page: 0, term: '' }),
    reportQuery(account, { section: 'storage', group: 'project', page: 0, term: '' })
];

export const Route = createFileRoute('/admin/media')({
    loader: ({ context: { queryClient, user } }) =>
        Promise.all(
            reports([user?.email, user?.role === 'admin']).map((query) =>
                queryClient.ensureQueryData(query)
            )
        ),
    component: MediaAndStorage,
    head: () => ({ meta: [{ title: 'Media and storage · Operations · Vizzy Studio' }] })
});

function MediaAndStorage() {
    const { user } = Route.useRouteContext();
    const account = [user?.email, user?.role === 'admin'];
    const report = useQuery(reports(account)[0]);
    const summary = report.data?.summary;
    const tile = 'rounded-box outline-accent hover:bg-hover focus-visible:outline-2';
    return (
        <>
            <PageHead title="Media and storage" />
            <div className="grid grid-cols-2 overflow-hidden rounded-box border border-line md:grid-cols-4 md:divide-x md:divide-line">
                <Metric title="Active projects" value={summary?.projects ?? '…'}>
                    {summary ? summary.checked + ' checked' : ' '}
                </Metric>
                <Metric title="Project storage" value={summary ? bytes(summary.bytes) : '…'}>
                    Original files
                </Metric>
                <Link to="/admin/projects" search={{ review: 'missing' }} className={tile}>
                    <Metric title="Media issues" value={summary?.media ?? '…'}>
                        Projects needing repair
                    </Metric>
                </Link>
                <Link to="/admin/projects" search={{ review: 'inactive' }} className={tile}>
                    <Metric title="Inactive projects" value={summary?.counts.inactive ?? '…'}>
                        No change in 180 days
                    </Metric>
                </Link>
            </div>
            <ProjectReport section="storage" account={account} />
        </>
    );
}
