# Roles and permissions

## Scope

Better Auth continues to own identity, sessions and the primary account role. Roles are fixed (decision 33):
each person has one platform role, and there are no custom roles or groups (decision 42). Operations shows the
ladder read-only under **People → Roles**.

| Role          | Account role | Adds                                                                                                                 |
| ------------- | ------------ | -------------------------------------------------------------------------------------------------------------------- |
| Viewer        | `viewer`     | Opens the Gallery, the projects shared with them and released presentations, and uses controllers                    |
| Editor        | `user`       | Create projects, edit slides and source, show drafts on walls that allow them, build signage loops (`projects.edit`) |
| Operator      | `operator`   | Operations: Facility, Content and Execution (walls, devices, signage, project library, media, processing, capacity)  |
| Administrator | `admin`      | People, Activity (audit log) and Settings, and acting as another person                                              |

Project access (owner, editor, viewer) stays per project and intersects with the platform role: changing a project
needs both the Editor rung and the project's owner or editor role, so a Viewer only views, even on a project that lists
them as its editor. The server checks this in `canEditProject`, `ownsProject`, project and loop creation, drafts on
walls and loop editing; Studio hides what the server would refuse. Publishing still needs Operator, Administrator or the
`trustedPublisher` flag (below).

## New and existing accounts

The Presenter role is dropped and the Gallery is open to anyone in the room (decision 37), so the lowest rung covers
everyone who only watches and presents. A new account starts as **Viewer**, unless a project already lists their email
as owner or editor when they first sign in: then they start as **Editor**, so an invitation keeps working. An account
with no stored role is a Viewer. Administrators move people up or down on **People**.

Existing accounts are moved once with `apps/web/tools/role-ladder-migration.ts` (a dry run unless `--apply`, safe to
repeat). Operators and Administrators stay. Every `user` account, and any account with no role, becomes Editor if it
holds `trustedPublisher` or the retired `canManageSignage` flag or owns or edits a project that is not deleted, and
Viewer otherwise. Each changed account keeps its previous role in `ladderMigration`. Run it after the release that adds
the Viewer rung:

```sh
SERVER_DATABASE_URL=... bun --conditions=production apps/web/tools/role-ladder-migration.ts
SERVER_DATABASE_URL=... bun --conditions=production apps/web/tools/role-ladder-migration.ts --apply
```

Until it is applied, existing `user` accounts stay Editors.

Signage belongs to Operators and Administrators; the old per-account signage flag is gone. The account grant
`trustedPublisher` lets an Editor publish projects they own or edit (decision 40). Operators and Administrators may give
or remove it, as before the redesign (decision 48); the server refuses everyone else. It is set with **Trusted
publisher** in the person's menu on **People → Users**, which only Administrators open. The change is recorded in
Activity and applies on their next request. The grant is kept when a role changes.

## Changing a role

Open **People → Users** as an administrator and choose **Change role** in a person's menu. The change takes effect on
their next request. Gateways poll the policy revision every three seconds to refresh Studio, Yjs and signed-in Gallery
and controller connections. You cannot change your own role.

## Rehearse an upgrade

Provide a read-only source URI in VIZZY_UPGRADE_SOURCE and a separate disposable MongoDB replica set. The rehearsal
reads only role and trustedPublisher. It copies those fields into a random database with synthetic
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
