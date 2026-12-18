# Roles and permissions

## Scope

Better Auth continues to own identity, sessions and the primary account role. Roles are fixed (decision 33):
each person has one platform role, and there are no custom roles or groups (decision 42). Operations shows the
ladder read-only under **People → Roles**.

| Role          | Account role | Adds                                                                                                                   |
| ------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Editor        | `user`       | Create projects, edit slides and source, show drafts on walls that allow them, build signage loops from their projects |
| Operator      | `operator`   | Operations: Facility, Content and Execution (walls, devices, signage, project library, media, processing, capacity)    |
| Administrator | `admin`      | People, Activity (audit log) and Settings, and acting as another person                                                |

Project access (owner, editor, viewer) stays per project. Only a project's owner publishes it (decision 40), whatever
the platform role.

The account flags `trustedPublisher` and `canManageSignage` can no longer be granted from Operations. Existing values
are still read when permissions are resolved; removing them is a separate change to the auth and project
authorisation code.

## Changing a role

Open **People → Users** as an administrator and choose **Change role** in a person's menu. The change takes effect on
their next request. Gateways poll the policy revision every three seconds to refresh Studio, Yjs and signed-in Gallery
and controller connections. You cannot change your own role.

## Rehearse an upgrade

Provide a read-only source URI in VIZZY_UPGRADE_SOURCE and a separate disposable MongoDB replica set. The rehearsal
reads only role, trustedPublisher and canManageSignage. It copies those fields into a random database with synthetic
identities, runs two concurrent migrations and checks each resolved permission set against the ladder above. It drops
only its scratch database. Use the test port shown below only if it belongs to your disposable instance.

```sh
export VIZZY_TEST_MONGO='mongodb://127.0.0.1:29478/?directConnection=true'
bun --no-env-file --conditions=production tooling/testing/roles-rehearsal.ts
```

Require zero differences.

## Deployment and recovery

Back up the user collection and rolePolicy with the rest of the database. On startup each gateway runs the versioned
migration. Existing user records receive roleIds, permissionsVersion and a snapshot of the previous role and flags. A
conditional update preserves concurrent account changes. Accounts created later resolve their defaults at sign-in.

Earlier releases stored custom roles in the `roles` and `roleHistory` collections. This release ignores them: people
who held a custom role keep only the permissions of their platform role. To restore the exact pre-upgrade state follow
the [full recovery procedure](STUDIO_RC.md#rollback).
