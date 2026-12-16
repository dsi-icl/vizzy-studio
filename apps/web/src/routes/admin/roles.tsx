import { catalogue, effective, permissions, type RoleDefinition } from '@repo/db/permissions';
import { Button } from '@repo/ui/components/button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { $roles, $changeRole } from '~/server/roles.fns';

export const Route = createFileRoute('/admin/roles')({
    validateSearch: (input: Record<string, unknown>): { account?: string } =>
        typeof input.account === 'string' ? { account: input.account } : {},
    component: Roles
});
type Snapshot = Awaited<ReturnType<typeof $roles>>;
const empty: RoleDefinition = {
    id: '',
    name: '',
    description: '',
    system: false,
    permissions: [],
    revision: 0
};
const field = 'w-full rounded-md border bg-background px-3 py-2 text-sm';
function toggle<T>(list: T[], item: T) {
    return list.includes(item) ? list.filter((k) => k !== item) : [...list, item];
}
function Roles() {
    const { account } = Route.useSearch();
    const query = useQuery({
        queryKey: ['role-policy'],
        queryFn: () => $roles(),
        refetchOnWindowFocus: false
    });
    if (!query.data)
        return (
            <div className="p-6">{query.isError ? 'Unable to load roles.' : 'Loading roles…'}</div>
        );
    return <Editor key={account} initial={query.data} account={account} />;
}
function Editor({ initial, account }: { initial: Snapshot; account?: string }) {
    const [data, setData] = useState(initial);
    const { user } = Route.useRouteContext();
    const [tab, select] = useState(account ? 'Assignments' : 'Roles');
    const [role, setRole] = useState<RoleDefinition>(data.roles[0]);
    const [person, setPerson] = useState(
        data.users.find((u) => u.email === account) ?? data.users[0]
    );
    const [ids, setIds] = useState(person?.roles ?? []);
    const client = useQueryClient();
    const mutation = useMutation({
        mutationFn: $changeRole,
        async onSuccess(id) {
            const updated = await $roles();
            setData(updated);
            client.setQueryData(['role-policy'], updated);
            const r = updated.roles.find((r) => r.id === id);
            if (r) setRole(r);
            const u = updated.users.find((u) => u.id === person?.id);
            if (u) {
                setPerson(u);
                setIds(u.roles);
            }
            toast.success('Changes saved');
        },
        onError: (e) => toast.error(e.message)
    });
    const count = (id: string) => data.users.filter((u) => u.roles.includes(id)).length;
    const draft = data.roles.map((r) => (r.id === role.id ? role : r));
    const affected = data.users.filter(
        (u) =>
            u.roles.includes(role.id) &&
            effective(u.roles, data.roles).join() !== effective(u.roles, draft).join()
    );
    const custom = data.roles.filter((r) => !r.system);
    const active = effective(ids, data.roles);
    const assigned = effective(person?.roles ?? [], data.roles);
    const changed = permissions.filter((p) => active.includes(p) !== assigned.includes(p));
    return (
        <div className="space-y-4 pb-10 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                {['Roles', 'Assignments', 'History'].map((t) => (
                    <Button
                        key={t}
                        size="sm"
                        variant={tab === t ? 'default' : 'outline'}
                        onClick={() => select(t)}
                    >
                        {t}
                    </Button>
                ))}
                <span className="ml-auto text-xs text-muted-foreground">
                    Revision {data.revision}
                </span>
                <Button size="sm" variant="outline" onClick={() => location.reload()}>
                    Reload
                </Button>
            </div>
            {mutation.isError && (
                <p role="alert" className="text-destructive">
                    {mutation.error.message}
                </p>
            )}
            {tab === 'Roles' && (
                <div className="grid gap-5 md:grid-cols-[15rem_1fr]">
                    <aside className="space-y-1">
                        <Button className="mb-2 w-full" onClick={() => setRole(empty)}>
                            New role
                        </Button>
                        {data.roles.map((r) => (
                            <button
                                key={r.id}
                                type="button"
                                aria-pressed={r.id === role.id}
                                onClick={() => setRole(r)}
                                className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left hover:bg-muted aria-pressed:bg-muted"
                            >
                                <span className="break-all">
                                    {r.name}
                                    {r.system && (
                                        <span className="block text-xs text-muted-foreground">
                                            Built in
                                        </span>
                                    )}
                                </span>
                                <span>{count(r.id)}</span>
                            </button>
                        ))}
                    </aside>
                    <section className="space-y-4 rounded-lg border p-5">
                        <div className="flex items-center justify-between gap-4">
                            <h3 className="text-lg font-semibold">
                                {role.id ? role.name : 'New role'}
                            </h3>
                            {role.id && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                        setRole({
                                            ...role,
                                            id: '',
                                            name: role.name + ' copy',
                                            system: false,
                                            revision: 0,
                                            description: role.system ? '' : role.description
                                        })
                                    }
                                >
                                    Duplicate grants
                                </Button>
                            )}
                        </div>
                        {role.system ? (
                            <p className="text-muted-foreground">
                                Managed in Users. Duplicating these permissions excludes protected
                                account and staff rights.
                            </p>
                        ) : (
                            <>
                                <label className="block">
                                    Name
                                    <input
                                        className={field}
                                        value={role.name}
                                        maxLength={64}
                                        onChange={(e) => setRole({ ...role, name: e.target.value })}
                                    />
                                </label>
                                <label className="block">
                                    Description
                                    <input
                                        className={field}
                                        value={role.description}
                                        maxLength={320}
                                        onChange={(e) =>
                                            setRole({ ...role, description: e.target.value })
                                        }
                                    />
                                </label>
                            </>
                        )}
                        {Object.entries(groups).map(([group, keys]) => (
                            <fieldset
                                key={group}
                                className="grid gap-2 border-t pt-3 md:grid-cols-2"
                            >
                                <legend className="font-semibold">{group}</legend>
                                {permissions
                                    .filter((p) => keys.includes(p.split('.')[0]))
                                    .map((p) => {
                                        const implied =
                                            p === 'processing.view' &&
                                            role.permissions.includes('processing.manage');
                                        return (
                                            <label key={p} className="flex items-center gap-2">
                                                <input
                                                    disabled={role.system || implied}
                                                    type="checkbox"
                                                    checked={
                                                        implied || role.permissions.includes(p)
                                                    }
                                                    onChange={() =>
                                                        setRole({
                                                            ...role,
                                                            permissions: toggle(role.permissions, p)
                                                        })
                                                    }
                                                />
                                                {catalogue[p]}
                                            </label>
                                        );
                                    })}
                            </fieldset>
                        ))}
                        {!role.system && (
                            <>
                                <p aria-live="polite">
                                    {count(role.id)} assigned · {affected.length}{' '}
                                    {affected.length === 1 ? 'account' : 'accounts'} will change
                                    permissions
                                </p>
                                <Button
                                    disabled={!role.name.trim() || mutation.isPending}
                                    onClick={() =>
                                        mutation.mutate({
                                            data: {
                                                revision: data.revision,
                                                change: {
                                                    kind: 'role',
                                                    id: role.id || undefined,
                                                    revision: role.revision,
                                                    name: role.name,
                                                    description: role.description,
                                                    permissions: role.permissions
                                                }
                                            }
                                        })
                                    }
                                >
                                    Save role
                                </Button>
                            </>
                        )}
                    </section>
                </div>
            )}
            {tab === 'Assignments' && person && (
                <div className="grid gap-5 md:grid-cols-2">
                    <section className="space-y-4 rounded-lg border p-5">
                        <label className="block">
                            Account
                            <select
                                className={field}
                                value={person.id}
                                onChange={(e) => {
                                    const u = data.users.find((u) => u.id === e.target.value)!;
                                    setPerson(u);
                                    setIds(u.roles);
                                }}
                            >
                                {data.users.map((u) => (
                                    <option key={u.id} value={u.id}>
                                        {u.email}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <p>
                            Built in ·{' '}
                            {data.roles
                                .filter((r) => r.system && ids.includes(r.id))
                                .map((r) => r.name)
                                .join(', ')}
                        </p>
                        {!custom.length && <p>Create a custom role in Roles first.</p>}
                        {custom.map((r) => (
                            <label key={r.id} className="flex gap-3">
                                <input
                                    type="checkbox"
                                    disabled={user?.email === person.email}
                                    checked={ids.includes(r.id)}
                                    onChange={() => setIds(toggle(ids, r.id))}
                                />
                                <span>
                                    {r.name}
                                    <small className="block text-muted-foreground">
                                        {r.description}
                                    </small>
                                </span>
                            </label>
                        ))}
                        {user?.email === person.email ? (
                            <p>Another administrator can update your assignments.</p>
                        ) : (
                            <Button
                                disabled={
                                    mutation.isPending ||
                                    [...ids].sort().join() === [...person.roles].sort().join()
                                }
                                onClick={() =>
                                    mutation.mutate({
                                        data: {
                                            revision: data.revision,
                                            change: {
                                                kind: 'assign',
                                                user: person.id,
                                                roles: custom
                                                    .filter((r) => ids.includes(r.id))
                                                    .map((r) => r.id)
                                            }
                                        }
                                    })
                                }
                            >
                                Save assignments
                            </Button>
                        )}
                    </section>
                    <section className="space-y-3 rounded-lg border p-5">
                        <h3 className="font-semibold">Effective permissions</h3>
                        {active.length === 0 && <p>Standard project permissions only.</p>}
                        {active.map((p) => (
                            <div key={p}>
                                {catalogue[p]}
                                <p className="text-xs text-muted-foreground">
                                    {data.roles
                                        .filter(
                                            (r) =>
                                                ids.includes(r.id) &&
                                                effective([r.id], data.roles).includes(p)
                                        )
                                        .map((r) => r.name)
                                        .join(', ')}
                                </p>
                            </div>
                        ))}
                        {changed.map((p) => (
                            <p key={p}>
                                {active.includes(p) ? 'Adding' : 'Removing'} · {catalogue[p]}
                            </p>
                        ))}
                    </section>
                </div>
            )}
            {tab === 'History' && (
                <section className="divide-y rounded-lg border">
                    {!data.events.length && <p className="p-4">No role changes yet.</p>}
                    {data.events.map((e) => (
                        <div key={e._id} className="space-y-1 p-4 break-words">
                            <strong>
                                {e.actor} · {e.action} ·{' '}
                                {data.roles.find((r) => r.id === e.target)?.name ?? e.target}
                            </strong>
                            <p>{new Date(e.at).toISOString()}</p>
                            <p className="text-muted-foreground">
                                {[e.before, e.after]
                                    .map(
                                        (list) =>
                                            list
                                                .map(
                                                    (id) =>
                                                        data.roles.find((r) => r.id === id)?.name ??
                                                        id
                                                )
                                                .join(', ') || 'None'
                                    )
                                    .join(' → ')}
                            </p>
                        </div>
                    ))}
                </section>
            )}
        </div>
    );
}
const groups = {
    'Publishing and signage': ['project', 'signage'],
    'Media and processing': ['media', 'processing'],
    'Walls and installation': ['walls', 'devices', 'cluster', 'audit', 'inputs']
};
