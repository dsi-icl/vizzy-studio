// Move background-style layers into slide backgrounds in every stored commit (decision 88). Dry
// run unless --apply is supplied. Uses SERVER_DATABASE_URL. Safe to repeat: moved commits have no
// style layers left. Readers accept only the moved format.
import { parseArgs } from 'node:util';

import { moveStoredBackgrounds } from '@repo/db/collections';
import { MongoClient } from 'mongodb';

const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
const uri = process.env.SERVER_DATABASE_URL;
if (!uri) throw Error('Set SERVER_DATABASE_URL');
const client = await MongoClient.connect(uri);
try {
    const rows = await moveStoredBackgrounds(client.db(), !!values.apply);
    for (const row of rows)
        console.log(
            row.projectId,
            row.id,
            row.workingCopy ? 'working copy' : 'version',
            row.slides + (row.slides === 1 ? ' slide' : ' slides')
        );
    console.log({
        database: client.db().databaseName,
        [values.apply ? 'commitsMoved' : 'commitsToMove']: rows.length,
        [values.apply ? 'slidesMoved' : 'slidesToMove']: rows.reduce((n, r) => n + r.slides, 0)
    });
} finally {
    await client.close();
}
