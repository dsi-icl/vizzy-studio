import { MongoClient, type Db } from 'mongodb';
import { test as base } from 'playwright/test';

import { readHarnessManifest } from './harness';

export * from 'playwright/test';

/**
 * Every spec's `test`. Preferences live on the account (decision 105), so each test starts with
 * the seeded accounts' preferences cleared, as a test once started with an empty browser.
 */
export const test = base.extend<{ freshPreferences: void }, { harnessDatabase: Db }>({
    harnessDatabase: [
        // Playwright reads fixtures from a destructured first argument, even an empty one.
        // oxlint-disable-next-line no-empty-pattern
        async ({}, use) => {
            // The stack's own database (seed.mjs).
            const client = await MongoClient.connect(
                process.env.SERVER_DATABASE_URL ??
                    'mongodb://localhost:37017/vizzy?replicaSet=rs0&directConnection=true'
            );
            await use(client.db());
            await client.close();
        },
        { scope: 'worker' }
    ],
    freshPreferences: [
        async ({ harnessDatabase }, use) => {
            const owners = Object.values(readHarnessManifest().actors).map(({ id }) => id);
            await harnessDatabase
                // oxlint-disable-next-line repo/no-direct-db-collection -- Playwright has no in-process gateway.
                .collection<{ _id: string }>('accountPreferences')
                .deleteMany({ _id: { $in: owners } });
            await use();
        },
        { auto: true }
    ]
});
