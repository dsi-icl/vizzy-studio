import { userInfo } from 'node:os';

import { db } from '@repo/db';

import { objectStore } from '../src/lib/assetStorage';
import { APP_DATA_DIR, ASSET_DIR } from '../src/lib/serverVariables';
import { inspectRetirement, retireUpload, restoreUpload } from '../src/server/assetRetention';

const [id, action, token, ...extra] = process.argv.slice(2);
const location = { directory: ASSET_DIR, dataDir: APP_DATA_DIR, store: objectStore() };
try {
    if (id && !action)
        console.log(JSON.stringify(await inspectRetirement(db, location, id), null, 2));
    else if (id && action === '--offline-restore' && token && !extra.length) {
        await restoreUpload(db, location, id, token, userInfo().username);
        console.log('Restored upload', id);
    } else if (id && action === '--offline-backups-cleared' && token && !extra.length) {
        await retireUpload(db, location, id, token, userInfo().username);
        console.log('Retired upload', id);
    } else
        throw Error('Expected ASSET_ID [--offline-restore|--offline-backups-cleared PLAN_TOKEN]');
} finally {
    await db.client.close();
}
