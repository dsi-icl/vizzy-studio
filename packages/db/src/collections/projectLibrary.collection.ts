import '@tanstack/react-start/server-only';
import type { Db } from 'mongodb';

import type { Collaborator } from '../schema';

type StaffMetadata = { labels?: string[]; collections?: string[]; note?: string };
type ProjectAccess = {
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
        signage: db.collection('signageSlideshows'),
        metadata: db.collection<StaffMetadata>('projectAdminMetadata'),
        definitions: db.collection('projectLibraryDefinitions')
    };
}
