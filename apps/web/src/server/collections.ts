import '@tanstack/react-start/server-only';
import { db } from '@repo/db';
import { createCollections } from '@repo/db/collections';
import type { SessionDocument, UserDocument } from '@repo/db/documents';

import { JobDocument } from '~/lib/jobs/types';

import type { ServerDocument } from './serverRegistry.types';

// ── Typed collection layer ────────────────────────────────────────────────────

export const dbCol = createCollections(db);

// ── Raw MongoDB collections ───────────────────────────────────────────────────
// Better Auth owns users/sessions write path — kept raw permanently.
// jobs uses Date timestamps and is an infrastructure concern — kept raw.
// servers is cluster bookkeeping written on a timer — kept raw.

export const collections = {
    users: db.collection<UserDocument>('user'),
    sessions: db.collection<SessionDocument>('session'),
    jobs: db.collection<JobDocument>('jobs'),
    servers: db.collection<ServerDocument>('servers')
} as const;
