# Roles and permissions

## Scope

Better Auth continues to own identity, sessions and the primary account role. Roles are fixed (decisions 33 and
107): Public, User, Operator and Administrator. Public is anyone not signed in, such as a visitor at the Gallery; each
account has one of the other three, and there are no custom roles or groups (decision 42). Operations shows the
ladder read-only under **People → Roles**.

| Role          | Account role | Adds                                                                                                                 |
| ------------- | ------------ | -------------------------------------------------------------------------------------------------------------------- |
| Public        | none         | Opens the Gallery and public presentations, without signing in                                                       |
| User          | `user`       | Create projects, edit slides and source, show drafts on walls that allow them, build signage loops (`projects.edit`) |
| Operator      | `operator`   | Operations: Facility, Content and Execution (walls, devices, signage, project library, media, processing, capacity)  |
| Administrator | `admin`      | People, Activity (audit log) and Settings, and acting as another person                                              |

What someone may do inside a project comes from their project role (owner, editor, viewer): changing a project needs
the project's owner or editor role, and a project viewer opens the slides read-only (decision 100). The server checks this in `canEditProject`, `ownsProject`, project and loop creation, drafts on
walls and loop editing; Studio hides what the server would refuse. Publishing still needs Operator, Administrator or the
`trustedPublisher` flag (below).

## New and existing accounts

New accounts start as **User** (`user`), and an account with no stored role is a User, as before (decision 48). The
platform Viewer is gone and Editor is now User (decision 107): on startup the migration stores every `viewer` or
`editor` account as `user`, with no alias for either name. Their access to each project is unchanged, since it comes
from their project role. Any other stored role fails closed: the account holds no capability, not even a grant, and
People shows **No role** until an administrator sets one.

Signage belongs to Operators and Administrators; the old per-account signage flag is gone. The account grant
`trustedPublisher` lets a User publish projects they own or edit (decision 40). Publishing needs edit rights, and the server and Studio check both. The server lets Operators and
Administrators give or remove it, as before the redesign (decision 48), and refuses everyone else
(`$adminSetUserTrustedPublisher`). Administrators set it with **Trusted publisher** in the person's menu on
**People → Users**, which stays Administrators only. Operators and Administrators also set it on **Operations →
Content → Trusted publishers** (decision 97): they find a person by at least two characters of a name or email
(`$operatorFindPeople`, at most 20 people, each with only id, name, email, role and the grant) and grant or revoke it
there. The change is recorded in Activity and applies on their next request. The grant is kept when a role changes.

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
