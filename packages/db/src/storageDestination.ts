import { createHash } from 'node:crypto';

import type { Db } from 'mongodb';

import { decryptValue, type SecretEnvelope } from './configEnvelope';
export const destinationKey = 'storage.destination';
type Destination = {
    _id: string;
    key: string;
    value: string;
    version: number;
    updatedAt: string;
    updatedBy: string;
    encrypted: boolean;
};
export function destinationId(namespace: string | undefined) {
    return namespace ? 's3:' + createHash('sha256').update(namespace).digest('hex') : 'local';
}
// A permanent, non-secret guard shared by directly configured and agent-managed services.
// Never repoint a live cluster as a side effect of a restart or credential rotation.
export async function verifyDestination(
    database: Db,
    namespace: string | undefined,
    initialize = true,
    configKey?: string
): Promise<void> {
    const value = destinationId(namespace);
    const config = database.collection<Destination>('config');
    const filter = { _id: destinationKey };
    if (initialize) {
        const managed = await database
            .collection<{ key: string; secret?: SecretEnvelope }>('config')
            .findOne(
                { key: 'storage.s3' },
                {
                    projection: configKey ? { secret: 1 } : { key: 1 },
                    readConcern: { level: 'majority' }
                }
            );
        if (managed && configKey) {
            if (!managed.secret) throw Error('Missing encrypted storage destination');
            const settings = decryptValue(managed.secret, configKey) as Record<string, string>;
            if (namespace !== storageNamespace(settings))
                throw Error('Configured storage destination mismatch');
        }
        if (managed && !configKey) return verifyDestination(database, namespace, false);

        try {
            await config.updateOne(
                filter,
                {
                    $setOnInsert: {
                        key: destinationKey,
                        value,
                        version: 1,
                        updatedAt: new Date().toISOString(),
                        updatedBy: 'startup',
                        encrypted: false
                    }
                },
                { upsert: true, writeConcern: { w: 'majority' } }
            );
        } catch (error) {
            if ((error as { code?: number }).code !== 11000) throw error;
        }
    }
    const record = await config.findOne(filter, {
        readConcern: { level: 'majority' },
        projection: { value: 1 }
    });
    if (record?.value !== value)
        throw Error(
            'Storage destination differs from the installation. Check the S3 endpoint and bucket before starting.'
        );
}
export function storageNamespace(settings: Record<string, string>) {
    return new URL(settings.VIZZY_S3_ENDPOINT).origin + '/' + settings.VIZZY_S3_BUCKET;
}
