import '@tanstack/react-start/server-only';
import type { Db } from 'mongodb';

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
