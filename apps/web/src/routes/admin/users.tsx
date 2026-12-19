import {
    DotsThreeIcon,
    EyeIcon,
    ProhibitIcon,
    ArrowCounterClockwiseIcon,
    SealCheckIcon,
    UserGearIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { isAccountRole } from '@repo/db/permissions';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { DateDisplay } from '@repo/ui/components/date-display';
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { Status } from '@repo/ui/components/status';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link, createFileRoute, useHydrated, useNavigate, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { EmptyList } from '~/components/library/AdminFeedback';
import { PeopleTabs } from '~/components/operations/PeopleTabs';
import { ROLE_LADDER, roleName, roleOf, type PlatformRole } from '~/components/operations/roles';
import { ResourceTable, useAdminRows } from '~/components/ResourceTable';
import { lockRecoveryTabs } from '~/lib/recoverySession';
import {
    $adminImpersonateUser,
    $adminSetUserBanStatus,
    $adminSetUserRole,
    $adminSetUserTrustedPublisher,
    type $adminListUsers
} from '~/server/admin.fns';
import { adminUsersQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/users')({
    loader: ({ context }) => context.queryClient.ensureQueryData(adminUsersQueryOptions()),
    component: People,
    head: () => ({ meta: [{ title: 'People · Operations · Vizzy Studio' }] })
});

type Person = Awaited<ReturnType<typeof $adminListUsers>>[number];

function People() {
    const { data: users } = useSuspenseQuery(adminUsersQueryOptions());
    const active = users.filter((u) => !u.banned).length;
    const suspended = users.length - active;
    const trusted = users.filter((u) => u.trustedPublisher === true).length;
    const { rows, toolbar, reset } = useAdminRows(
        users,
        'Search by name or email',
        (u) => [u.name, u.email].join(' '),
        [
            {
                title: 'Role',
                all: 'Any role',
                options: ROLE_LADDER.map((r) => r.name),
                key: (u) => roleName(u.role)
            },
            {
                title: 'Status',
                all: 'Any status',
                options: ['Active', 'Suspended'],
                key: (u) => (u.banned ? 'Suspended' : 'Active')
            }
        ]
    );
    return (
        <>
            <PageHead
                title="People"
                description={`${active} active${suspended ? `, ${suspended} suspended` : ''}. Roles add up from Editor to Administrator.`}
            />
            <PeopleTabs current="users" people={users.length} />
            <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_300px]">
                <div className="flex min-w-0 flex-col gap-4">
                    {toolbar}
                    <PeopleTable rows={rows} reset={reset} />
                </div>
                <aside aria-labelledby="h-ladder" className="xl:border-l xl:border-line xl:pl-8">
                    <SectionHead
                        id="h-ladder"
                        title="Roles"
                        aside={<span className="text-text-2">highest first</span>}
                    />
                    <ul className="flex flex-col divide-y divide-line">
                        {ROLE_LADDER.map((role) => (
                            <li key={role.id} className="flex flex-col gap-0.5 py-3">
                                <span className="flex justify-between font-semibold">
                                    {role.name}
                                    <span className="font-normal text-text-2">
                                        {users.filter((u) => roleOf(u.role) === role.id).length}
                                    </span>
                                </span>
                                <span className="text-text-2">{role.summary}</span>
                            </li>
                        ))}
                    </ul>
                    <p className="flex flex-col gap-0.5 border-t border-line py-3">
                        <span className="flex justify-between font-semibold">
                            Trusted publishers
                            <span className="font-normal text-text-2">{trusted}</span>
                        </span>
                        <span className="text-text-2">
                            A grant, not a role: an Editor holding it publishes projects they own or
                            edit.
                        </span>
                    </p>
                    <Link to="/admin/roles" className="text-accent-text hover:underline">
                        What each role can do
                    </Link>
                </aside>
            </div>
        </>
    );
}

function PeopleTable({ rows, reset }: { rows: Person[]; reset?: () => void }) {
    const hydrated = useHydrated();
    const { data: me } = useSuspenseQuery(authQueryOptions());
    return (
        <ResourceTable
            data={rows}
            getId={(u) => u.id}
            empty={
                <EmptyList title="No one matches" reset={reset}>
                    Try part of a name or email address.
                </EmptyList>
            }
            columns={[
                {
                    id: 'person',
                    header: 'Person',
                    cell: ({ row: { original: u } }) => (
                        <span className="flex min-w-0 flex-col">
                            <span className="font-medium">
                                {u.name || u.email.split('@')[0]}
                                {u.id === me?.id ? (
                                    <span className="text-text-2"> (you)</span>
                                ) : null}
                            </span>
                            <span className="truncate font-mono text-text-2">{u.email}</span>
                        </span>
                    )
                },
                {
                    id: 'role',
                    header: 'Role',
                    cell: ({ row: { original: u } }) => (
                        <span className="flex flex-col">
                            {roleName(u.role)}
                            {u.trustedPublisher === true ? (
                                <span className="text-text-2">Trusted publisher</span>
                            ) : null}
                        </span>
                    )
                },
                {
                    id: 'created',
                    header: 'Created',
                    cell: ({ row }) => (
                        <span className="text-text-2">
                            <DateDisplay title={hydrated} value={row.original.createdAt} />
                        </span>
                    )
                },
                {
                    id: 'seen',
                    header: 'Last seen',
                    cell: ({ row: { original: u } }) =>
                        u.banned ? (
                            <Status tone="err" icon={ProhibitIcon}>
                                Suspended
                            </Status>
                        ) : (
                            <span className="flex flex-col">
                                <span className="text-text-2">
                                    <DateDisplay
                                        title={hydrated}
                                        value={u.lastSeen}
                                        fallback="Never"
                                    />
                                </span>
                                {u.isActiveSession ? (
                                    <span className="text-text-2">Session live</span>
                                ) : null}
                            </span>
                        )
                },
                {
                    id: 'actions',
                    header: () => <span className="sr-only">Actions</span>,
                    cell: ({ row }) => (
                        <PersonMenu person={row.original} self={row.original.id === me?.id} />
                    )
                }
            ]}
        />
    );
}

function PersonMenu({ person, self }: { person: Person; self: boolean }) {
    const queryClient = useQueryClient();
    const router = useRouter();
    const navigate = useNavigate();
    const [confirm, setConfirm] = useState<
        'suspend' | 'act' | 'grant' | 'revoke' | PlatformRole | null
    >(null);
    // A click on the server-rendered trigger would be lost before hydration; it opens once live.
    const hydrated = useHydrated();
    const name = person.name || person.email;
    const role = roleOf(person.role);
    const trusted = person.trustedPublisher === true;
    const changeRole = useMutation({
        mutationFn: (next: PlatformRole) =>
            $adminSetUserRole({ data: { userId: person.id, userEmail: person.email, role: next } }),
        onSuccess: (_, next) => {
            void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
            toast.success(`${name} is now ${roleName(next)}`);
            setConfirm(null);
        },
        onError: (e: Error) => toast.error(e.message)
    });
    const grant = useMutation({
        mutationFn: (trustedPublisher: boolean) =>
            $adminSetUserTrustedPublisher({ data: { userId: person.id, trustedPublisher } }),
        onSuccess: (_, trustedPublisher) => {
            void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
            toast.success(
                trustedPublisher
                    ? `${name} is a trusted publisher`
                    : `${name} is no longer a trusted publisher`
            );
            setConfirm(null);
        },
        onError: (e: Error) => toast.error(e.message)
    });
    const ban = useMutation({
        mutationFn: (banned: boolean) =>
            $adminSetUserBanStatus({ data: { userId: person.id, banned } }),
        onSuccess: (_, banned) => {
            void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
            toast.success(banned ? `${name} suspended` : `${name} reinstated`);
            setConfirm(null);
        },
        onError: (e: Error) => toast.error(e.message)
    });
    const act = useMutation({
        mutationFn: async () => {
            await $adminImpersonateUser({ data: { userId: person.id } });
            lockRecoveryTabs();
        },
        onSuccess: async () => {
            await queryClient.cancelQueries();
            queryClient.clear();
            await router.invalidate();
            if (typeof window !== 'undefined') {
                window.location.assign('/');
                return;
            }
            void navigate({ to: '/' });
        },
        onError: (e: Error) => toast.error(e.message || 'Could not act as this person')
    });
    const nextRole = isAccountRole(confirm) ? confirm : null;
    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <Button
                            variant="ghost"
                            size="icon"
                            disabled={!hydrated}
                            aria-label={`Actions for ${name}`}
                        />
                    }
                >
                    <DotsThreeIcon weight="bold" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuSub>
                        <DropdownMenuSubTrigger disabled={self}>
                            <UserGearIcon />
                            Change role
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                            <DropdownMenuRadioGroup
                                value={role}
                                onValueChange={(value) => setConfirm(value as PlatformRole)}
                            >
                                {ROLE_LADDER.map((r) => (
                                    <DropdownMenuRadioItem key={r.id} value={r.id}>
                                        {r.name}
                                    </DropdownMenuRadioItem>
                                ))}
                            </DropdownMenuRadioGroup>
                        </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuCheckboxItem
                        closeOnClick
                        checked={trusted}
                        onCheckedChange={(checked) => setConfirm(checked ? 'grant' : 'revoke')}
                    >
                        <SealCheckIcon />
                        <span className="flex flex-col">
                            Trusted publisher
                            <span className="text-text-2">
                                {role === 'user'
                                    ? 'Publishes projects they own or edit.'
                                    : role === 'viewer'
                                      ? 'No effect while a Viewer: it applies once they are an Editor.'
                                      : `${roleName(role)}s already publish. Kept if the role becomes Editor.`}
                            </span>
                        </span>
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuItem
                        disabled={self || role === 'admin' || person.banned === true}
                        onClick={() => setConfirm('act')}
                    >
                        <EyeIcon />
                        <span className="flex flex-col">
                            Act as {person.name?.split(' ')[0] || 'them'}
                            <span className="text-text-2">
                                See Vizzy as they do. Recorded in Activity.
                            </span>
                        </span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {person.banned ? (
                        <DropdownMenuItem disabled={self} onClick={() => ban.mutate(false)}>
                            <ArrowCounterClockwiseIcon />
                            Reinstate
                        </DropdownMenuItem>
                    ) : (
                        <DropdownMenuItem
                            variant="destructive"
                            disabled={self}
                            onClick={() => setConfirm('suspend')}
                        >
                            <ProhibitIcon />
                            Suspend
                        </DropdownMenuItem>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
            <ConfirmDialog
                open={!!nextRole && nextRole !== role}
                onOpenChange={(open) => !open && setConfirm(null)}
                title={`Make ${name} ${nextRole ? roleName(nextRole) : ''}?`}
                description={
                    nextRole
                        ? `${ROLE_LADDER.find((r) => r.id === nextRole)!.summary} The change applies on their next request.`
                        : ''
                }
                confirmLabel="Change role"
                pending={changeRole.isPending}
                onConfirm={() => nextRole && changeRole.mutate(nextRole)}
            />
            <ConfirmDialog
                open={confirm === 'grant' || confirm === 'revoke'}
                onOpenChange={(open) => !open && setConfirm(null)}
                title={
                    confirm === 'grant'
                        ? `Make ${name} a trusted publisher?`
                        : `Remove ${name}’s trusted-publisher grant?`
                }
                description={
                    confirm === 'grant'
                        ? role === 'viewer'
                            ? 'Viewers cannot edit, so the grant has no effect until they are an Editor. Then they publish projects they own or edit. Recorded in Activity.'
                            : 'They can publish projects they own or edit, from the next request. Recorded in Activity.'
                        : role === 'viewer'
                          ? 'As a Viewer they could not publish with it. Recorded in Activity.'
                          : role === 'user'
                            ? 'They keep editing but can no longer publish. Releases already published stay. Recorded in Activity.'
                            : `Their ${roleName(role)} role still publishes. Recorded in Activity.`
                }
                confirmLabel={confirm === 'grant' ? 'Grant' : 'Remove grant'}
                pending={grant.isPending}
                onConfirm={() => grant.mutate(confirm === 'grant')}
            />
            <ConfirmDialog
                open={confirm === 'suspend'}
                onOpenChange={(open) => !open && setConfirm(null)}
                title={`Suspend ${name}?`}
                description="They are signed out and cannot sign in until reinstated. Their projects stay as they are."
                confirmLabel="Suspend"
                danger
                pending={ban.isPending}
                onConfirm={() => ban.mutate(true)}
            />
            <ConfirmDialog
                open={confirm === 'act'}
                onOpenChange={(open) => !open && setConfirm(null)}
                title={`Act as ${name}?`}
                description="You see Vizzy as they do until you stop. A banner shows on every screen, and everything you do is recorded in Activity."
                confirmLabel="Act as them"
                pending={act.isPending}
                onConfirm={() => act.mutate()}
            />
        </>
    );
}
