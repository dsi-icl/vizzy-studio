// Number releases published before release numbers were stored (decision 92). Dry run unless
// --apply is supplied. Uses SERVER_DATABASE_URL. Safe to repeat: numbered versions are skipped.
import { parseArgs } from 'node:util';

import { numberExistingReleases } from '@repo/db/collections';
import { MongoClient } from 'mongodb';

const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
const uri = process.env.SERVER_DATABASE_URL;
if (!uri) throw Error('Set SERVER_DATABASE_URL');
const client = await MongoClient.connect(uri);
try {
    const { plan, refused } = await numberExistingReleases(client.db(), !!values.apply);
    for (const row of plan) console.log(row.key, row.id, 'Release ' + row.releaseNumber);
    // Left unchanged: numbering would put these formats' releases out of publish order.
    for (const format of refused) console.log('refused', format.key, format.reason);
    console.log({
        database: client.db().databaseName,
        [values.apply ? 'numbered' : 'wouldNumber']: plan.length,
        refused: refused.length
    });
} finally {
    await client.close();
}
