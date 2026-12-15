import type { Db, Document } from 'mongodb';

// Only for the managed local stack and its isolated regression databases.
export function developmentCollections(db: Db) {
    if (!/^vizzy_dev(?:_test_[a-f0-9]+)?$/.test(db.databaseName))
        throw Error('Expected a local development database');
    return {
        user: db.collection('user'),
        config: db.collection('config'),
        projects: db.collection('projects'),
        commits: db.collection('commits'),
        walls: db.collection('walls'),
        devices: db.collection('devices'),
        assets: db.collection('assets'),
        processingWorkers: db.collection('processingWorkers'),
        vizzyClusterMembers: db.collection('vizzyClusterMembers'),
        workspaceReleases: db.collection<Document & { _id: string }>('workspaceReleases'),
        workspaceHeads: db.collection('workspaceHeads')
    };
}
export function developmentWorkspace<H extends Document, O extends Document, A extends Document>(
    db: Db
) {
    developmentCollections(db);
    return {
        client: db.client,
        heads: db.collection<H>('workspaceHeads'),
        objects: db.collection<O>('workspaceObjects'),
        access: db.collection<A>('workspaceAccess')
    };
}
