import { userInfo } from 'node:os';

import { db } from '@repo/db';

import { objectStore } from '../src/lib/assetStorage';
import { APP_DATA_DIR, ASSET_DIR } from '../src/lib/serverVariables';
import {
    retirementInventory,
    indexDeletedUpload,
    inspectRetirement,
    retireUpload,
    restoreUpload
} from '../src/server/assetRetention';
import { checkArchiveCoverage, verifyArchive } from './storage-archive';

const [id, action, token, ...extra] = process.argv.slice(2);
const location = { directory: ASSET_DIR, dataDir: APP_DATA_DIR, store: objectStore() };
try {
    if (id === '--inventory' && !token) {
        for await (const row of retirementInventory(db, location, action)) {
            console.log(JSON.stringify(row));
            if (row.status === 'inspection-failed') process.exitCode = 1;
        }
    } else if (id && !action)
        console.log(JSON.stringify(await inspectRetirement(db, location, id), null, 2));
    else if (id && action === '--offline-index' && !token)
        console.log('Indexed', await indexDeletedUpload(db, location, id, userInfo().username));
    else if (id && action === '--offline-verified-backup' && token && extra.length === 2) {
        if (!location.store) throw Error('Requires S3 storage');
        const plan = await inspectRetirement(db, location, id);
        const entries = await verifyArchive(extra[0], extra[1]);
        checkArchiveCoverage(entries, plan);
        await retireUpload(db, location, id, token, userInfo().username);
        console.log('Retired upload', id, 'archive', extra[1]);
    } else if (id && action === '--offline-restore' && token && !extra.length) {
        await restoreUpload(db, location, id, token, userInfo().username);
        console.log('Restored upload', id);
    } else if (id && action === '--offline-backups-cleared' && token && !extra.length) {
        await retireUpload(db, location, id, token, userInfo().username);
        console.log('Retired upload', id);
    } else
        throw Error(
            'Expected ASSET_ID [--offline-index | --offline-restore TOKEN | --offline-backups-cleared TOKEN | --offline-verified-backup TOKEN DIRECTORY DIGEST]'
        );
} finally {
    await db.client.close();
}
