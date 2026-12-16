# Roles and permissions

## Scope

Better Auth continues to own identity, sessions and the primary account role. Administrator, Operator and User are protected account roles. Publisher and Signage Manager map to the existing independent account flags. Custom roles add application permissions. Assigning a custom role never changes the primary account role or confers project membership.

| Area            | Delegable capabilities                                                 | Additional conditions                                                                        |
| --------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Projects        | Publish, view project audits                                           | Existing project access checks remain. Code and Git still require edit access.               |
| Media           | Public library management, processing overview, processing management  | Processing actions require access to the processing page.                                    |
| Signage         | Playlist management                                                    | Creator or playlist editor rules still apply.                                                |
| Installation    | Wall management, device management, cluster statistics, audit explorer | Device identities and Portal grants remain separate from human accounts.                     |
| Programmability | Approved input management                                              | Requires project edit access. Existing publisher and impersonation restrictions still apply. |

Account lifecycle, impersonation, role administration, configuration, global project access, unrestricted wall control and system-wide signage control retain their existing protected staff rules. Project collaborator management and trusted publisher assignment remain available to operators. A custom role cannot turn its holder into a Better Auth administrator.

## Migration contract

Compare the effective permission set with the pre-migration implementation, including every primary role and every combination of both flags. Treat a missing primary role as User. Stop on unknown primary roles. Preserve explicit grants even when a primary role already supplies them. Keep project collaborators, device records and published releases unchanged. Use stable IDs for assignments so a rename never changes membership.

## Using Admin → Roles

1. Open **Roles** as an administrator. Select **New role**, or select an existing role and choose **Duplicate grants**. The number beside a role counts assigned accounts. Duplication copies only the permissions shown.
2. Choose a unique name, explain who should receive the role, and select the permissions. Processing management includes viewing the processing queue. Review the affected account count before saving.
3. In **Assignments**, choose an account and select one or more custom roles. The preview lists each effective permission, its sources and the changes that saving will make. Uncheck a role to remove its assignment. Ask another administrator to change your own assignments.
4. Review **History** for the latest 100 saved role changes. Built-in roles and individual publishing and signage grants are maintained on **Users**. Their changes remain in the existing account audit records. An empty custom role grants no permissions. Removing every grant retires its effect while keeping its identity and history.

If a second administrator saves first, reload the page and review their changes before saving again. Custom role changes and assignment history share a MongoDB transaction. Production requires a replica set. Server requests resolve current assignments from MongoDB. Gateways poll the policy revision every three seconds to refresh Studio, Yjs and signed-in Gallery and controller connections. Device enrollment and Portal grants retain their own lifecycles. Revoking a custom role leaves independent project membership intact. Active user queries refresh every 30 seconds in the foreground. These intervals describe scheduling, not guaranteed propagation times. Reload an open page to refresh its controls immediately.

## Rehearse an upgrade

Provide a read-only source URI in VIZZY_UPGRADE_SOURCE and a separate disposable MongoDB replica set. The rehearsal reads only role, trustedPublisher and canManageSignage. It copies those fields into a random database with synthetic identities, exercises two concurrent migrations and checks assignments and edits. It drops only its scratch database. Use the test port shown below only if it belongs to your disposable instance.

```sh
export VIZZY_TEST_MONGO='mongodb://127.0.0.1:29478/?directConnection=true'
bun --no-env-file --conditions=production tooling/testing/roles-rehearsal.ts
```

Require zero differences. The baseline is the branch **after** signage and publishing were separated. For earlier installations, review signage managers who also need publishing and grant Trusted Publisher separately. No automatic broadening of access occurs.

## Deployment and recovery

Back up the user collection, roles, rolePolicy and roleHistory with the rest of the database. On startup each gateway runs the versioned migration. Existing user records receive roleIds, permissionsVersion and a snapshot of the previous role and flags. A conditional update preserves concurrent account changes. Accounts created later resolve their defaults at sign-in. The original role and flags remain authoritative for built-in assignments.

Keep older gateways offline while enabling custom roles. Before rolling back, record every custom assignment and freeze role administration. The earlier binary ignores custom grants, so account privileges can change. Reverting to RC1 also restores its old signage and media behaviour. To restore the exact pre-upgrade state follow the [full recovery procedure](STUDIO_RC.md#rollback). Do not restore the user collection independently from role history and application data.
