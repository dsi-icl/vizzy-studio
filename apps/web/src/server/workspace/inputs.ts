import { createHash } from 'node:crypto';

import { getConfigValue, setConfigValue } from '@repo/db/config';
import type { ClientSession } from 'mongodb';

import { z } from '~/lib/zod';

import type { Binding } from './feed';
import { WorkspaceError } from './store';

// Provisioned only by operators. The project API never accepts URLs or subscription payloads.
const schema = z
    .array(
        z
            .object({
                name: z
                    .string()
                    .regex(/^[a-z][a-z0-9-]{0,39}$/)
                    .refine((n) => n !== 'constructor'),
                url: z
                    .string()
                    .max(2048)
                    .refine((raw) => {
                        try {
                            const u = new URL(raw);
                            return u.protocol === 'wss:' && !u.username && !u.password && !u.hash;
                        } catch {
                            return false;
                        }
                    }),
                subscribe: z.string().max(4096).optional()
            })
            .strict()
    )
    .max(4)
    .refine((rows) => new Set(rows.map((row) => row.name)).size === rows.length);

const key = (id: string, name: string) => 'workspace-input.' + id + '.' + name;
export async function catalog() {
    const result = schema.safeParse((await getConfigValue('workspace-inputs.catalog')) ?? []);
    if (!result.success) throw new WorkspaceError('Invalid operator input catalogue', 503);
    return result.data.map((input) => ({
        ...input,
        digest: createHash('sha256').update(JSON.stringify(input)).digest('hex')
    }));
}
export async function inputSettings(
    id: string,
    change?: { name: string; enabled: boolean; email: string },
    session?: ClientSession
) {
    const inputs = await catalog();
    if (change) {
        const input = inputs.find((i) => i.name === change.name);
        if (!input) throw new WorkspaceError('Unknown input', 404);
        await setConfigValue(
            {
                key: key(id, input.name),
                value: change.enabled ? input.digest : false,
                updatedBy: change.email
            },
            session
        );
    }
    return Promise.all(
        inputs.map(async (input) => ({
            ...input,
            enabled:
                change?.name === input.name
                    ? change.enabled
                    : (await getConfigValue(key(id, input.name))) === input.digest
        }))
    );
}
export async function approvedInputs(id: string): Promise<Binding[]> {
    return (await inputSettings(id)).filter((row) => row.enabled);
}
