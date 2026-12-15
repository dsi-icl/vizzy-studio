import { env } from '@repo/env';
import '@tanstack/react-start/server-only';
import type { ClientSession } from 'mongodb';

import { type SecretEnvelope, encryptValue, decryptValue } from './configEnvelope';
import { db } from './index';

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

// Workspace settings share the existing configuration collection but have their
// own namespace. The key index makes competing first writes mutually exclusive.
export type WorkspaceSettings = {
    sdk: 1;
    services?: Record<string, { mode: 'always' | 'demand'; warm: boolean; version: number }>;
    boundTasks?: string[];
    library?: Record<string, string>;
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
    updatedBy: string,
    session?: ClientSession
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
            {
                upsert: version === 0,
                ...(session ? { session } : { writeConcern: { w: 'majority' as const } })
            }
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
        return decryptValue(configRecord.secret, env.SERVER_CONFIG_ENCRYPTION_KEY) as T;
    return (configRecord.value ?? null) as T | null;
}

export async function setConfigValue(
    input: {
        key: string;
        value: unknown;
        encrypted?: boolean;
        updatedBy: string;
    },
    session?: ClientSession
): Promise<void> {
    const now = new Date().toISOString();
    const prev = await configCollection().findOne({ key: input.key }, { session });
    const version = (prev?.version ?? 0) + 1;

    if (input.encrypted) {
        const secret = encryptValue(input.value, env.SERVER_CONFIG_ENCRYPTION_KEY);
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
            { upsert: true, session }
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
        { upsert: true, session }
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
