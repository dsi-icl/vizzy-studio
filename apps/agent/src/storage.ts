import { MongoClient } from 'mongodb';

import {
    encryptValue,
    decryptValue,
    type SecretEnvelope
} from '../../../packages/db/src/configEnvelope';
import { verifyDestination, storageNamespace } from '../../../packages/db/src/storageDestination';
import { checkStorage, parse, storageKeys, save, read } from './deployment';

const keys = [...storageKeys, 'VIZZY_S3_REGION'];
const key = 'storage.s3';
type RecordDoc = {
    _id: string;
    key: string;
    version: number;
    encrypted: boolean;
    secret: SecretEnvelope;
    updatedBy: string;
    updatedAt: string;
    value: null;
};
function storage(values: Record<string, string>) {
    const config: Record<string, string> = {};
    for (const k of keys) {
        const v = values[k];
        if (v == null || v === '') continue;
        if (typeof v !== 'string' || /[\r\n\0]/.test(v)) throw Error('Invalid ' + k);
        config[k] = v;
    }
    if (!config.VIZZY_S3_ENDPOINT) throw Error('Missing VIZZY_S3_ENDPOINT');
    checkStorage(config);
    return config;
}
function render(env: Record<string, string>, s3: Record<string, string>, managed: boolean) {
    const result = { ...env };
    for (const k of keys) delete result[k];
    Object.assign(result, s3);
    if (managed) result.VIZZY_STORAGE_CONFIG = 'collection';
    return Object.entries(result)
        .map(([k, v]) => k + '=' + v + '\n')
        .join('');
}
// Only explicit import may create the cluster-wide record. Never overwrite an existing destination.
export async function resolveStorage(text: string, create = false) {
    const env = parse(text);
    if (!env.SERVER_DATABASE_URL || !env.SERVER_CONFIG_ENCRYPTION_KEY)
        throw Error('Missing database or configuration key');
    const client = new MongoClient(env.SERVER_DATABASE_URL, { serverSelectionTimeoutMS: 6000 });
    try {
        const records = client.db().collection<RecordDoc>('config');
        if (create) {
            const value = storage(env);
            await verifyDestination(
                client.db(),
                storageNamespace(value),
                true,
                env.SERVER_CONFIG_ENCRYPTION_KEY
            );

            const added = await records.updateOne(
                { key },
                {
                    $setOnInsert: {
                        _id: key,
                        key,
                        version: 1,
                        updatedAt: new Date().toISOString(),
                        updatedBy: 'vizzy-agent',
                        value: null,
                        encrypted: true,
                        secret: encryptValue(value, env.SERVER_CONFIG_ENCRYPTION_KEY)
                    }
                },
                { upsert: true, writeConcern: { w: 'majority' } }
            );
            if (!added.upsertedCount) throw Error('storage.s3 already configured');
        }
        const record = await records.findOne({ key }, { readConcern: { level: 'majority' } });
        if (!record) {
            if (env.VIZZY_STORAGE_CONFIG === 'collection')
                throw Error('Missing storage.s3 configuration');
            return text;
        }
        if (!record.encrypted || !record.secret) throw Error('Expected encrypted storage.s3');
        const resolved = storage(
            decryptValue(record.secret, env.SERVER_CONFIG_ENCRYPTION_KEY) as Record<string, string>
        );
        for (const k of ['VIZZY_S3_ENDPOINT', 'VIZZY_S3_BUCKET'])
            if (env[k] && env[k] !== resolved[k])
                throw Error('Storage destination mismatch. Migrate storage before activating.');
        if (
            (env.VIZZY_STORAGE_CONFIG === 'local' || env.IMAGE_MARTIN_URL) &&
            !env.VIZZY_S3_ENDPOINT
        )
            throw Error('Migrate local media before switching to shared storage');
        await verifyDestination(
            client.db(),
            storageNamespace(resolved),
            true,
            env.SERVER_CONFIG_ENCRYPTION_KEY
        );
        return render(env, resolved, true);
    } finally {
        await client.close();
    }
}
export async function syncStorage(dir: string, create = false, adopt = false) {
    const studio = dir + '/studio.env',
        worker = dir + '/worker.env';
    const text = read(studio);
    if (!create && !adopt && parse(text).VIZZY_STORAGE_CONFIG !== 'collection') return;
    const result = await resolveStorage(text, create);
    if (parse(result).VIZZY_STORAGE_CONFIG !== 'collection')
        throw Error('Missing storage.s3 configuration');
    const next = render(parse(read(worker)), storage(parse(result)), false);
    save(worker, next);
    save(studio, result);
}
