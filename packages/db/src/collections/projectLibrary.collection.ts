import '@tanstack/react-start/server-only';
import type { Db, Document } from 'mongodb';

import type { Collaborator } from '../schema';

type StaffMetadata = {
    undo?: {
        actor: string;
        operation: string;
        expires: number;
        field: 'labels' | 'collections';
        before: string[];
        after: string[];
    };
    labels?: string[];
    collections?: string[];
    note?: string;
};
type ProjectAccess = {
    description?: string;
    tags?: string[];
    authorOrganisation?: string;
    name: string;
    collaborators: Collaborator[];
    deletedAt?: number | null;
    deletedBy?: string;
    updatedAt: number;
};

// Separate staff data from the project document used by public and author routes.
export function projectLibraryCollections(db: Db) {
    return {
        projects: db.collection('projects'),
        access: db.collection<ProjectAccess>('projects'),
        assets: db.collection('assets'),
        commits: db.collection('commits'),
        imageText: db.collection('projectImageText'),
        search: db.collection('projectSlideIndex'),
        signage: db.collection('signageSlideshows'),
        metadata: db.collection<StaffMetadata>('projectAdminMetadata'),
        definitions: db.collection('projectLibraryDefinitions')
    };
}

export function operationsCollections<Job extends Document = Document>(db: Db) {
    return {
        jobs: db.collection<Job>('jobs'),
        audits: db.collection('audits'),
        checks: db.collection('libraryProjectChecks'),
        inspections: db.collection('libraryAssetChecks'),
        maintenance: db.collection<{
            _id: string;
            owner?: string;
            until?: Date;
            checked?: Date;
            done?: number;
            total?: number;
            assets?: number;
            eligible?: number;
            read?: number;
            empty?: number;
            skipped?: number;
            pending?: number;
            lastError?: Date;
            requested?: Date;
        }>('libraryMaintenance'),
        workers: db.collection<{
            _id: string;
            kind: string;
            pool: string;
            host: string;
            seen: Date;
            slots: number;
        }>('processingWorkers')
    };
}

/** Allow isolated restore checks to open the same collection set on a separate database. */
export function workspaceCollections<
    T extends {
        releases: Document;
        partitions: Document;
        journal: Document;
        runs: Document;
        activity: Document;
        heads: Document;
        objects: Document;
        access: Document;
    }
>(db: Db) {
    return {
        client: db.client,
        releases: db.collection<T['releases']>('workspaceReleases'),
        partitions: db.collection<T['partitions']>('workspacePartitions'),
        journal: db.collection<T['journal']>('workspaceJournal'),
        runs: db.collection<T['runs']>('workspaceRuns'),
        activity: db.collection<T['activity']>('workspaceActivity'),
        heads: db.collection<T['heads']>('workspaceHeads'),
        objects: db.collection<T['objects']>('workspaceObjects'),
        access: db.collection<T['access']>('workspaceAccess')
    };
}

export function uploadCollections<Session extends Document = Document>(db: Db) {
    return {
        grants: db.collection<{ _id: string; projectId: string; userEmail: string; expires: Date }>(
            'uploadGrants'
        ),
        accepted: db.collection<{
            _id: string;
            grant: string;
            committed?: boolean;
            projectId: string;
            userEmail: string;
            expires: Date;
        }>('uploadAcceptances'),
        sessions: db.collection<Session>('sharedUploads')
    };
}

// Offline retention checks must include every presentation revision and branch.
export function retentionCollections(db: Db) {
    return {
        ...projectLibraryCollections(db),
        settings: db.collection('config'),
        walls: db.collection('walls'),
        drafts: db.collection('ydocs'),
        receipts: db.collection('assetPurgeReceipts')
    };
}
