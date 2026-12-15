import { getConfigValue, setConfigValue } from '@repo/db/config';
import type { ClientSession } from 'mongodb';

import { inputCatalog, bindingDigest, inputKey } from '../../lib/workspaceInputs';
import type { Binding } from './feed';
import { WorkspaceError } from './store';

// Provisioned only by operators. The project API never accepts URLs or subscription payloads.
export async function catalog() {
    const result = inputCatalog.safeParse((await getConfigValue('workspace-inputs.catalog')) ?? []);
    if (!result.success) throw new WorkspaceError('Invalid operator input catalogue', 503);
    return result.data.map((input) => ({
        ...input,
        digest: bindingDigest(input)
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
                key: inputKey(id, input.name),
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
                    : (await getConfigValue(inputKey(id, input.name))) === input.digest
        }))
    );
}
export async function approvedInputs(id: string): Promise<Binding[]> {
    return (await inputSettings(id)).filter((row) => row.enabled);
}
