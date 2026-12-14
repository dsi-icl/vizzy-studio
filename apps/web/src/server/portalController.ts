import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CONTROLLER_DIR } from '~/lib/serverVariables';

export function portalControllerUrl(projectId: string): string {
    return `/api/portal/v1/controllers/${projectId}`;
}

export async function hasPortalController(
    projectId: string,
    controllerDir: string = CONTROLLER_DIR
): Promise<boolean> {
    try {
        const html = await readFile(join(controllerDir, projectId, 'controller.html'), 'utf8');
        return html.trim().length > 0;
    } catch {
        return false;
    }
}

export async function resolveControlUrl(
    projectId: string,
    configuredUrl: string | null | undefined,
    controllerDir: string = CONTROLLER_DIR
): Promise<string | undefined> {
    const configured = configuredUrl?.trim();
    if (configured) return configured;
    return (await hasPortalController(projectId, controllerDir))
        ? portalControllerUrl(projectId)
        : undefined;
}
