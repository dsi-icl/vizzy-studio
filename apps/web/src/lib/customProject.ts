interface CustomProjectFields {
    customPort?: number | null;
}

interface LegacyCustomUrlFields {
    customRenderUrl?: string | null;
    customControlUrl?: string | null;
    customRenderProxy?: boolean;
}

// CUTOVER
type CustomProject = CustomProjectFields & LegacyCustomUrlFields;

export function isCustomProject(project: CustomProjectFields): boolean {
    return typeof project.customPort === 'number';
}

// CUTOVER: drop the legacy arm, then inline this as `isCustomProject(p) ? servePath : undefined`.
function target(project: CustomProject, servePath: string, legacy: string | null | undefined) {
    if (isCustomProject(project)) return servePath;
    return legacy?.trim() || undefined;
}

// CUTOVER
export function customRenderTarget(project: CustomProject, servePath: string): string | undefined {
    return target(project, servePath, project.customRenderUrl);
}

// CUTOVER
export function customControlTarget(project: CustomProject, servePath: string): string | undefined {
    return target(project, servePath, project.customControlUrl);
}

/** CUTOVER: restore the unconditional strip and the `Omit<T, ...>` return type. */
export function withoutLegacyCustomUrls<T extends object>(project: T): T {
    if (!isCustomProject(project as CustomProjectFields)) return project;
    const {
        customRenderUrl: _renderUrl,
        customControlUrl: _controlUrl,
        customRenderProxy: _proxy,
        ...rest
    } = project as T & LegacyCustomUrlFields;
    return rest as T;
}
