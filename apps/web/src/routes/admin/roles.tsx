import { CheckIcon } from '@phosphor-icons/react';
import { PageHead } from '@repo/ui/components/page-head';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { Fragment } from 'react';

import { PeopleTabs } from '~/components/operations/PeopleTabs';
import {
    PUBLISHERS,
    PUBLIC_ROLE,
    ROLE_LADDER,
    ROLE_MATRIX,
    roleOf,
    roleRank
} from '~/components/operations/roles';
import { adminUsersQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/roles')({
    loader: ({ context }) => context.queryClient.ensureQueryData(adminUsersQueryOptions()),
    component: Roles,
    head: () => ({ meta: [{ title: 'Roles · Operations · Vizzy Studio' }] })
});

/** A04/role-matrix: the fixed ladder, read only (decision 33). */
function Roles() {
    const { data: users } = useSuspenseQuery(adminUsersQueryOptions());
    const ladder = [PUBLIC_ROLE, ...[...ROLE_LADDER].reverse()];
    return (
        <>
            <PageHead
                title="People"
                description="Roles are fixed and add up from Public to Administrator. Change a person's role from People."
            />
            <PeopleTabs current="roles" people={users.length} />
            <div className="overflow-x-auto">
                <table className="w-full max-w-240 text-left">
                    <thead>
                        <tr className="border-b border-line text-text-2">
                            <th className="py-2.5 pr-4 font-medium">Can</th>
                            {ladder.map((role) => (
                                <th
                                    key={role.id}
                                    className="w-36 px-3 py-2.5 text-center font-medium"
                                >
                                    {role.name}
                                    <span className="block font-normal">
                                        {role.id === 'public'
                                            ? 'Not signed in'
                                            : `${users.filter((u) => roleOf(u.role) === role.id).length} people`}
                                    </span>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {ROLE_MATRIX.map(({ area, rows }) => (
                            <Fragment key={area}>
                                <tr>
                                    <th
                                        colSpan={ladder.length + 1}
                                        scope="colgroup"
                                        className="pt-5 pb-1.5 font-semibold"
                                    >
                                        {area}
                                    </th>
                                </tr>
                                {rows.map(([label, from]) => (
                                    <tr key={label} className="border-t border-line">
                                        <th scope="row" className="py-2 pr-4 font-normal">
                                            {label}
                                        </th>
                                        {ladder.map((role) => (
                                            <td key={role.id} className="px-3 py-2 text-center">
                                                {roleRank(role.id) >= roleRank(from) ? (
                                                    <CheckIcon
                                                        className="mx-auto size-4"
                                                        aria-label="Yes"
                                                    />
                                                ) : (
                                                    <span className="text-text-3" aria-label="No">
                                                        –
                                                    </span>
                                                )}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </Fragment>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="max-w-160 text-text-2">
                Only {PUBLISHERS} publish, and only projects they own or edit. What someone may do
                inside a project comes from their project role (owner, editor, viewer), set on each
                project: a project viewer looks at the slides and changes nothing. Acting on wall
                hardware happens in the hardware manager with the person’s own account.
            </p>
        </>
    );
}
