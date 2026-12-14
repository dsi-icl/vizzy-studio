import '@tanstack/react-start/server-only';
import { db } from '@repo/db';
import { createCollections } from '@repo/db/collections';
import type { SessionDocument, UserDocument } from '@repo/db/documents';

import { JobDocument } from '~/lib/jobs/types';
import type { PortalGrant } from '~/lib/portalTokens';
import type { Member, WallMonitor } from '~/server/cluster/registry';

import type { Partition } from './workspace/persistence';
import type { Release, Run } from './workspace/runs';
import type { Access, Head, Stored } from './workspace/store';
import type { Journal } from './workspace/trace';
// ── Typed collection layer ────────────────────────────────────────────────────

export const dbCol = createCollections(db);

// ── Raw MongoDB collections ───────────────────────────────────────────────────
// Better Auth owns users/sessions write path — kept raw permanently.
// jobs uses Date timestamps and is an infrastructure concern — kept raw.

export const collections = {
    portalGrants: db.collection<PortalGrant>('vizzyPortalGrants'),
    workspace: {
        releases: db.collection<Release>('workspaceReleases'),
        client: db.client,
        partitions: db.collection<Partition>('workspacePartitions'),
        journal: db.collection<Journal>('workspaceJournal'),
        runs: db.collection<Run>('workspaceRuns'),
        heads: db.collection<Head>('workspaceHeads'),
        objects: db.collection<Stored>('workspaceObjects'),
        access: db.collection<Access>('workspaceAccess')
    },
    cluster: {
        members: db.collection<Member>('vizzyClusterMembers'),
        monitors: db.collection<WallMonitor>('vizzyWallMonitors')
    },
    users: db.collection<UserDocument>('user'),
    sessions: db.collection<SessionDocument>('session'),
    jobs: db.collection<JobDocument>('jobs')
} as const;
