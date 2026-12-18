import { Link } from '@tanstack/react-router';

/** People and Roles under one head (A04): a link-tab strip with counts. */
export function PeopleTabs({ current, people }: { current: 'users' | 'roles'; people?: number }) {
    const tab =
        'flex h-10 items-center gap-1.5 border-b-2 border-transparent font-medium text-text-2 hover:text-text aria-[current=page]:border-text aria-[current=page]:text-text';
    return (
        <nav aria-label="People" className="-mt-2 flex gap-6 border-b border-line">
            <Link
                to="/admin/users"
                className={tab}
                aria-current={current === 'users' ? 'page' : undefined}
            >
                People
                {people !== undefined ? <span className="text-text-2">{people}</span> : null}
            </Link>
            <Link
                to="/admin/roles"
                className={tab}
                aria-current={current === 'roles' ? 'page' : undefined}
            >
                Roles <span className="text-text-2">3</span>
            </Link>
        </nav>
    );
}
