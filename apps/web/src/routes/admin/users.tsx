import {
    ChatCenteredSlashIcon,
    ChatCenteredTextIcon,
    DotsThreeVerticalIcon,
    GearIcon,
    PersonSimpleRunIcon,
    ProhibitIcon,
    ShieldCheckIcon,
    UserIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { DateDisplay } from '@repo/ui/components/date-display';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectTrigger
} from '@repo/ui/components/select';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link, createFileRoute, useHydrated, useNavigate, useRouter } from '@tanstack/react-router';
import { toast } from 'sonner';

import { useAdminRows } from '~/components/ResourceTable';
import { hasPermission } from '~/lib/permissions';
import { lockRecoveryTabs } from '~/lib/recoverySession';
import {
    $adminImpersonateUser,
    $adminSetUserBanStatus,
    $adminSetUserCanManageSignage,
    $adminSetUserRole,
    $adminSetUserTrustedPublisher
} from '~/server/admin.fns';
import { adminUsersQueryOptions } from '~/server/admin.queries';

export const Route = createFileRoute('/admin/users')({
    loader: ({ context }) => {
        return context.queryClient.ensureQueryData(adminUsersQueryOptions());
    },
    component: AdminUsers,
    head: () => ({
        meta: [{ title: 'Users · Admin · Vizzy Studio' }]
    })
});

function AdminUsers() {
    const hydrated = useHydrated();
    const { data: users } = useSuspenseQuery(adminUsersQueryOptions());
    const { data: currentUser } = useSuspenseQuery(authQueryOptions());
    const isAdminActor = currentUser?.role === 'admin';
    const queryClient = useQueryClient();
    const router = useRouter();
    const navigate = useNavigate();

    const banMutation = useMutation({
        mutationFn: async ({ userId, banned }: { userId: string; banned: boolean }) => {
            await $adminSetUserBanStatus({ data: { userId, banned } });
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
            toast.success('User updated');
        },
        onError: (e: any) => toast.error(e.message)
    });

    const roleMutation = useMutation({
        mutationFn: async ({
            userId,
            userEmail,
            role
        }: {
            userId?: string;
            userEmail: string;
            role: 'admin' | 'operator' | 'user';
        }) => {
            await $adminSetUserRole({ data: { userId, userEmail, role } });
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
            toast.success('User role updated');
        },
        onError: (e: any) => toast.error(e.message)
    });

    const trustedPublisherMutation = useMutation({
        mutationFn: async ({
            userId,
            trustedPublisher
        }: {
            userId: string;
            trustedPublisher: boolean;
        }) => {
            await $adminSetUserTrustedPublisher({ data: { userId, trustedPublisher } });
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
            toast.success('Trusted publisher status updated');
        },
        onError: (e: any) => toast.error(e.message)
    });

    const signageAccessMutation = useMutation({
        mutationFn: async ({
            userId,
            canManageSignage
        }: {
            userId: string;
            canManageSignage: boolean;
        }) => {
            await $adminSetUserCanManageSignage({ data: { userId, canManageSignage } });
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
            toast.success('Signage access updated');
        },
        onError: (e: any) => toast.error(e.message)
    });

    const impersonateMutation = useMutation({
        mutationFn: async ({ userId }: { userId: string }) => {
            await $adminImpersonateUser({ data: { userId } });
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
            navigate({ to: '/' });
        },
        onError: (e: any) => toast.error(e.message ?? 'Could not start impersonation')
    });

    const getRoleView = (
        role: unknown
    ): { value: 'admin' | 'operator' | 'user'; label: string } => {
        if (role === 'admin') return { value: 'admin', label: 'Admin' };
        if (role === 'operator') return { value: 'operator', label: 'Operator' };
        return { value: 'user', label: 'User' };
    };

    const roleIcon = (role: 'admin' | 'operator' | 'user') => {
        if (role === 'admin') return <ShieldCheckIcon size={10} />;
        if (role === 'operator') return <GearIcon size={10} />;
        return <UserIcon size={10} />;
    };

    const roleOptions: Array<{ value: 'admin' | 'operator' | 'user'; label: string }> = [
        { value: 'user', label: 'User' },
        { value: 'operator', label: 'Operator' },
        { value: 'admin', label: 'Admin' }
    ];

    const getPublishingView = (
        trustedPublisher: unknown
    ): { value: 'trusted' | 'blocked'; label: string } => {
        if (trustedPublisher === true) return { value: 'trusted', label: 'Trusted' };
        return { value: 'blocked', label: 'No grant' };
    };

    const publishingIcon = (value: 'trusted' | 'blocked') => {
        if (value === 'trusted') return <ChatCenteredTextIcon size={10} />;
        return <ChatCenteredSlashIcon size={10} />;
    };

    const publishingOptions: Array<{ value: 'trusted' | 'blocked'; label: string }> = [
        { value: 'blocked', label: 'No grant' },
        { value: 'trusted', label: 'Trusted' }
    ];

    const filteredRows = useAdminRows(users, 'Search users by email', (u) => u.email, [
        { title: 'roles', options: ['admin', 'operator', 'user'], key: (u) => u.role ?? 'user' },
        {
            title: 'statuses',
            options: ['Active', 'Banned'],
            key: (u) => (u.banned ? 'Banned' : 'Active')
        }
    ]);
    return (
        <div>
            <p className="mb-3 text-sm text-muted-foreground">
                Publishing and signage are separate grants. Admins and operators inherit both.
                Individual grants remain when a role changes.
            </p>
            {isAdminActor && (
                <Link
                    to="/admin/roles"
                    search={{ account: '' }}
                    className="my-3 inline-flex font-medium underline"
                >
                    Manage custom roles and permissions
                </Link>
            )}
            <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-muted-foreground">
                        <tr>
                            <th className="px-4 py-3 text-left font-medium">Email</th>
                            <th className="px-4 py-3 text-left font-medium">Role</th>
                            <th className="px-4 py-3 text-left font-medium">Publishing</th>
                            <th className="px-4 py-3 text-left font-medium">Signage</th>
                            <th className="px-4 py-3 text-left font-medium">Created</th>
                            <th className="px-4 py-3 text-left font-medium">Last seen</th>
                            <th className="px-4 py-3 text-left font-medium">Status</th>
                            <th className="px-4 py-3 text-left font-medium">Actions</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                        {filteredRows.length === 0 && (
                            <tr>
                                <td colSpan={8} className="p-8 text-center text-muted-foreground">
                                    No matching users. Clear the search or change the role filter.
                                </td>
                            </tr>
                        )}
                        {filteredRows.map((user) => {
                            const roleView = getRoleView(user.role);
                            const inherited = { role: roleView.value };
                            const publishingView = getPublishingView(user.trustedPublisher);
                            const signageAccess = user.canManageSignage === true;
                            const isCurrentUser =
                                typeof user?.id === 'string' &&
                                typeof currentUser?.id === 'string' &&
                                user.id === currentUser.id;
                            return (
                                <tr key={user.id} className="hover:bg-muted/30">
                                    <td className="px-4 py-3 font-mono text-xs">
                                        {isAdminActor ? (
                                            <Link
                                                className="underline decoration-muted-foreground/40 underline-offset-4"
                                                to="/admin/roles"
                                                search={{ account: user.email }}
                                            >
                                                {user.email}
                                            </Link>
                                        ) : (
                                            user.email
                                        )}
                                    </td>
                                    <td className="px-4 py-3">
                                        {isAdminActor ? (
                                            <Select
                                                value={roleView.value}
                                                onValueChange={(value) =>
                                                    roleMutation.mutate({
                                                        userId: user.id,
                                                        userEmail: user.email,
                                                        role: value as 'admin' | 'operator' | 'user'
                                                    })
                                                }
                                                disabled={
                                                    roleMutation.isPending ||
                                                    trustedPublisherMutation.isPending ||
                                                    banMutation.isPending ||
                                                    isCurrentUser
                                                }
                                            >
                                                <SelectTrigger
                                                    className={`h-7 min-w-24 rounded-full border-0 px-2 py-0.5 text-xs font-medium ${user.role === `admin` ? `bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400` : `bg-muted text-muted-foreground`}`}
                                                >
                                                    <span className="inline-flex items-center gap-1">
                                                        {roleIcon(roleView.value)}
                                                        {roleView.label}
                                                    </span>
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectGroup>
                                                        <SelectLabel>Role</SelectLabel>
                                                        {roleOptions.map((option) => (
                                                            <SelectItem
                                                                key={option.value}
                                                                value={option.value}
                                                            >
                                                                <span className="inline-flex items-center gap-1">
                                                                    {roleIcon(option.value)}
                                                                    {option.label}
                                                                </span>
                                                            </SelectItem>
                                                        ))}
                                                    </SelectGroup>
                                                </SelectContent>
                                            </Select>
                                        ) : (
                                            <span className="inline-flex h-7 min-w-24 items-center justify-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                                                {roleIcon(roleView.value)}
                                                {roleView.label}
                                            </span>
                                        )}
                                    </td>
                                    <td className="px-4 py-3">
                                        <Select
                                            value={publishingView.value}
                                            onValueChange={(value) =>
                                                trustedPublisherMutation.mutate({
                                                    userId: user.id,
                                                    trustedPublisher: value === 'trusted'
                                                })
                                            }
                                        >
                                            <SelectTrigger
                                                aria-label={'Publishing for ' + user.email}
                                                className="h-7 min-w-28 rounded-full border-0 bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                                            >
                                                <span className="inline-flex items-center gap-1">
                                                    {publishingIcon(publishingView.value)}
                                                    {hasPermission(inherited, 'project.publish')
                                                        ? user.trustedPublisher
                                                            ? 'Role + trusted'
                                                            : 'By role'
                                                        : publishingView.label}
                                                </span>
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectGroup>
                                                    <SelectLabel>Publishing</SelectLabel>
                                                    {publishingOptions.map((option) => (
                                                        <SelectItem
                                                            key={option.value}
                                                            value={option.value}
                                                        >
                                                            <span className="inline-flex items-center gap-1">
                                                                {publishingIcon(option.value)}
                                                                {option.label}
                                                            </span>
                                                        </SelectItem>
                                                    ))}
                                                </SelectGroup>
                                            </SelectContent>
                                        </Select>
                                    </td>
                                    <td className="px-4 py-3">
                                        <Select
                                            value={signageAccess ? 'manager' : 'none'}
                                            onValueChange={(value) =>
                                                signageAccessMutation.mutate({
                                                    userId: user.id,
                                                    canManageSignage: value === 'manager'
                                                })
                                            }
                                            disabled={
                                                !isAdminActor || signageAccessMutation.isPending
                                            }
                                        >
                                            <SelectTrigger
                                                aria-label={'Signage for ' + user.email}
                                                className="h-7 min-w-24 rounded-full border-0 bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                                            >
                                                {hasPermission(inherited, 'signage.manage')
                                                    ? signageAccess
                                                        ? 'Role + manager'
                                                        : 'By role'
                                                    : signageAccess
                                                      ? 'Manager'
                                                      : 'None'}
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectGroup>
                                                    <SelectLabel>Signage access</SelectLabel>
                                                    <SelectItem value="none">None</SelectItem>
                                                    <SelectItem value="manager">Manager</SelectItem>
                                                </SelectGroup>
                                            </SelectContent>
                                        </Select>
                                    </td>
                                    <td className="px-4 py-3 text-muted-foreground">
                                        <DateDisplay title={hydrated} value={user.createdAt} />
                                    </td>
                                    <td className="px-4 py-3 text-muted-foreground">
                                        <DateDisplay
                                            title={hydrated}
                                            value={user.lastSeen}
                                            fallback="Never"
                                        />
                                    </td>
                                    <td className="px-4 py-3">
                                        {user.banned ? (
                                            <span className="text-xs text-destructive">Banned</span>
                                        ) : (
                                            <div className="flex items-center gap-2">
                                                <span className="text-xs text-green-600 dark:text-green-400">
                                                    Active
                                                </span>
                                                {user.isActiveSession && (
                                                    <span className="text-[10px] text-muted-foreground">
                                                        Session live
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </td>
                                    <td className="px-4 py-3">
                                        {isAdminActor ? (
                                            <DropdownMenu>
                                                <DropdownMenuTrigger
                                                    className="rounded-lg p-1 hover:bg-muted"
                                                    disabled={
                                                        banMutation.isPending ||
                                                        trustedPublisherMutation.isPending ||
                                                        roleMutation.isPending ||
                                                        impersonateMutation.isPending
                                                    }
                                                >
                                                    <DotsThreeVerticalIcon className="size-4" />
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align="end">
                                                    <DropdownMenuItem
                                                        onClick={() =>
                                                            banMutation.mutate({
                                                                userId: user.id,
                                                                banned: !user.banned
                                                            })
                                                        }
                                                        disabled={isCurrentUser}
                                                        variant={
                                                            user.banned ? 'default' : 'destructive'
                                                        }
                                                    >
                                                        <ProhibitIcon size={14} />
                                                        {user.banned ? 'Unban' : 'Ban'}
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem
                                                        onClick={() =>
                                                            impersonateMutation.mutate({
                                                                userId: user.id
                                                            })
                                                        }
                                                        disabled={
                                                            isCurrentUser ||
                                                            roleView.value === 'admin' ||
                                                            user.banned === true
                                                        }
                                                    >
                                                        <PersonSimpleRunIcon size={14} />
                                                        Impersonate
                                                    </DropdownMenuItem>
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        ) : (
                                            <span className="text-xs text-muted-foreground">-</span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
