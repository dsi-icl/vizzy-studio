// Move existing accounts onto the role ladder with its Viewer rung (PLT-10, decisions 33 and 37).
// Editors (`user`) and accounts with no role become Editor when they publish, held the retired
// signage flag or own or edit a project, and Viewer otherwise; Operators and Administrators stay.
// Dry run unless --apply is supplied. Uses SERVER_DATABASE_URL. Safe to repeat.
import { parseArgs } from 'node:util';

import { RolesCollection } from '@repo/db/roles';
import { MongoClient } from 'mongodb';

const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
const uri = process.env.SERVER_DATABASE_URL;
if (!uri) throw Error('Set SERVER_DATABASE_URL');
const client = await MongoClient.connect(uri);
try {
    const { plan, unknown } = await new RolesCollection(client.db()).moveToLadder(!!values.apply);
    for (const row of plan) console.log(row.email, (row.from ?? 'no role') + ' -> ' + row.to);
    const count = (to: string) => plan.filter((row) => row.to === to).length;
    console.log({
        database: client.db().databaseName,
        [values.apply ? 'madeViewer' : 'wouldMakeViewer']: count('viewer'),
        [values.apply ? 'madeEditor' : 'wouldMakeEditor']: count('user'),
        // Roles outside the ladder: such accounts are refused until an administrator sets one.
        unknownRoles: unknown
    });
} finally {
    await client.close();
}
