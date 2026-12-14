import '@tanstack/react-start/server-only';
import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { env } from '@repo/env';

import { db } from './index';

const ALGO = 'aes-256-gcm';
const KEY_BYTES = 32;

type SecretEnvelope = {
    alg: 'aes-256-gcm';
    iv: string;
    tag: string;
    ciphertext: string;
};

type ConfigDoc = {
    key: string;
    scope?: 'workspace';
    projectId?: string;
    value?: unknown;
    encrypted?: boolean;
    secret?: SecretEnvelope;
    updatedAt: string;
    updatedBy: string;
    version: number;
};

function configCollection() {
    // oxlint-disable-next-line repo/no-direct-db-collection -- This is the shared DB package.
    return db.collection<ConfigDoc>('config');
}

function getKey(): Buffer {
    if (!env.SERVER_CONFIG_ENCRYPTION_KEY) {
        throw new Error(
            'SERVER_CONFIG_ENCRYPTION_KEY is required to encrypt/decrypt config secrets.'
        );
    }
    return createHash('sha256')
        .update(env.SERVER_CONFIG_ENCRYPTION_KEY, 'utf8')
        .digest()
        .subarray(0, KEY_BYTES);
}

function encryptValue(value: unknown): SecretEnvelope {
    const key = getKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGO, key, iv);
    const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
        alg: 'aes-256-gcm',
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: encrypted.toString('base64')
    };
}

function decryptValue(envelope: SecretEnvelope): unknown {
    const key = getKey();
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

    const decipher = createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
}

// Workspace settings share the existing configuration collection but have their
// own namespace. The key index makes competing first writes mutually exclusive.
export type WorkspaceSettings = {
    sdk: 1;
    boundTasks?: string[];
    schedules: Record<string, number>;
};
const workspaceFilter = (projectId: string) => ({
    scope: 'workspace' as const,
    projectId,
    key: 'workspace.' + projectId
});
export async function getWorkspaceSettings(projectId: string) {
    const row = await configCollection().findOne(workspaceFilter(projectId), {
        readConcern: { level: 'majority' }
    });
    return row ? { version: row.version, value: row.value as WorkspaceSettings } : null;
}
let workspaceIndex: Promise<string> | undefined;
export async function saveWorkspaceSettings(
    projectId: string,
    value: WorkspaceSettings,
    version: number,
    updatedBy: string
) {
    const rows = configCollection();
    workspaceIndex ??= rows
        .createIndex(
            { projectId: 1 },
            {
                unique: true,
                partialFilterExpression: { scope: 'workspace' },
                name: 'workspace_config'
            }
        )
        .catch((error) => {
            workspaceIndex = undefined;
            throw error;
        });
    await workspaceIndex;
    const filter = workspaceFilter(projectId);
    try {
        const result = await rows.updateOne(
            { ...filter, version },
            {
                $set: { value, updatedBy, updatedAt: new Date().toISOString(), encrypted: false },
                $inc: { version: 1 }
            },
            { upsert: version === 0, writeConcern: { w: 'majority' } }
        );
        return !!(result.matchedCount || result.upsertedCount);
    } catch (error) {
        if ((error as { code?: number }).code === 11000) return false;
        throw error;
    }
}

export async function getConfigValue<T>(key: string): Promise<T | null> {
    const configRecord = await configCollection().findOne({ key });
    if (!configRecord) return null;
    if (configRecord.encrypted && configRecord.secret)
        return decryptValue(configRecord.secret) as T;
    return (configRecord.value ?? null) as T | null;
}

export async function setConfigValue(input: {
    key: string;
    value: unknown;
    encrypted?: boolean;
    updatedBy: string;
}): Promise<void> {
    const now = new Date().toISOString();
    const prev = await configCollection().findOne({ key: input.key });
    const version = (prev?.version ?? 0) + 1;

    if (input.encrypted) {
        const secret = encryptValue(input.value);
        await configCollection().updateOne(
            { key: input.key },
            {
                $set: {
                    key: input.key,
                    encrypted: true,
                    secret,
                    value: null,
                    updatedAt: now,
                    updatedBy: input.updatedBy,
                    version
                }
            },
            { upsert: true }
        );
        return;
    }

    await configCollection().updateOne(
        { key: input.key },
        {
            $set: {
                key: input.key,
                encrypted: false,
                value: input.value,
                updatedAt: now,
                updatedBy: input.updatedBy,
                version
            },
            $unset: {
                secret: ''
            }
        },
        { upsert: true }
    );
}

export async function listConfigEntries(): Promise<
    Array<{
        key: string;
        encrypted: boolean;
        value: unknown;
        isSet: boolean;
        updatedAt: string;
        updatedBy: string;
        version: number;
    }>
> {
    const config = await configCollection()
        .find({ scope: { $ne: 'workspace' } })
        .sort({ key: 1 })
        .toArray();
    return config.map((configRecord) => ({
        key: configRecord.key,
        encrypted: !!configRecord.encrypted,
        value: configRecord.encrypted ? null : (configRecord.value ?? null),
        isSet: configRecord.encrypted
            ? !!configRecord.secret
            : configRecord.value !== undefined && configRecord.value !== null,
        updatedAt: configRecord.updatedAt,
        updatedBy: configRecord.updatedBy,
        version: configRecord.version
    }));
}

export type SmtpConfig = {
    host: string;
    port: number;
    secure: boolean;
    requireTLS: boolean;
    ignoreTLS: boolean;
    tlsRejectUnauthorized: boolean;
    tlsServername: string;
    connectionTimeoutMs: number;
    user: string;
    pass: string;
    from: string;
};

export async function getSmtpConfig(): Promise<SmtpConfig | null> {
    const [
        host,
        port,
        secure,
        requireTLS,
        ignoreTLS,
        tlsRejectUnauthorized,
        tlsServername,
        connectionTimeoutMs,
        user,
        pass,
        from
    ] = await Promise.all([
        getConfigValue<string>('smtp.host'),
        getConfigValue<number>('smtp.port'),
        getConfigValue<boolean>('smtp.secure'),
        getConfigValue<boolean>('smtp.requireTLS'),
        getConfigValue<boolean>('smtp.ignoreTLS'),
        getConfigValue<boolean>('smtp.tlsRejectUnauthorized'),
        getConfigValue<string>('smtp.tlsServername'),
        getConfigValue<number>('smtp.connectionTimeoutMs'),
        getConfigValue<string>('smtp.user'),
        getConfigValue<string>('smtp.pass'),
        getConfigValue<string>('smtp.from')
    ]);

    if (!host || !port || !user || !pass || !from) {
        return null;
    }

    return {
        host,
        port,
        secure: !!secure,
        requireTLS: !!requireTLS,
        ignoreTLS: !!ignoreTLS,
        tlsRejectUnauthorized: tlsRejectUnauthorized ?? true,
        tlsServername: tlsServername ?? '',
        connectionTimeoutMs:
            typeof connectionTimeoutMs === 'number' && Number.isFinite(connectionTimeoutMs)
                ? connectionTimeoutMs
                : 10000,
        user,
        pass,
        from
    };
}
