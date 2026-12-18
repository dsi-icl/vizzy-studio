import { z } from './zod';

export const libraryId = z.string().regex(/^[a-f0-9]{24}$/);
const term = z.string().trim().max(200);
export const ruleFields = [
    'name',
    'description',
    'authorOrganisation',
    'tags',
    'collaborators.email'
] as const;
const rule = z.object({ field: z.enum(ruleFields), value: term, exclude: z.boolean().optional() });
export const projectFilters = z.object({
    q: term.optional(),
    tags: z.array(term.min(1)).max(100).optional(),
    everyTag: z.boolean().optional(),
    owners: z.array(term.min(1)).max(100).optional(),
    organisations: z.array(term.min(1)).max(100).optional(),
    // Older saved views may include rules and single-value fields.
    rules: z.array(rule).max(10).optional(),
    anyRule: z.boolean().optional(),
    organisation: term.optional(),
    owner: term.optional(),
    tag: term.optional(),
    visibility: z.enum(['public', 'private']).optional(),
    publication: z.enum(['published', 'draft', 'changes']).optional(),
    archived: z.boolean().optional(),
    since: z.iso.date().optional(),
    until: z.iso.date().optional(),
    sort: z.enum(['name', 'updatedAt', 'createdAt', 'authorOrganisation']).optional(),
    ascending: z.boolean().optional()
});
export const reportOptions = z.object({
    section: z.enum(['health', 'storage', 'duplicates', 'bulk history']),
    group: z.enum(['owner', 'organisation', 'project']),
    page: z.number().int().min(0).max(100000),
    term: z.string().trim().max(200)
});
export type ReportOptions = z.infer<typeof reportOptions>;
export const reviewLabels = {
    missing: 'Broken references',
    failed: 'Processing failures',
    duplicates: 'Possible duplicates',
    inactive: 'Inactive for 180 days',
    ownerless: 'No owner'
} as const;
export const reviewFilter = z.enum(['missing', 'failed', 'duplicates', 'inactive', 'ownerless']);
export const staffFilters = projectFilters.extend({
    review: reviewFilter.optional(),
    project: libraryId.optional(),
    scope: z.enum(['metadata', 'draft', 'published', 'notes', 'images']).optional(),
    anyLabel: z.boolean().optional(),
    collection: z.union([libraryId, z.literal('none')]).optional(),
    // Keep existing single-label saved views readable.
    label: libraryId.optional(),
    labels: z.array(libraryId).max(100).optional()
});
export type ProjectFilters = z.infer<typeof projectFilters>;
export type StaffFilters = z.infer<typeof staffFilters>;
export function selectedFacets(f: ProjectFilters) {
    return {
        tags: f.tags ?? (f.tag ? [f.tag] : []),
        organisations: f.organisations ?? (f.organisation ? [f.organisation] : []),
        owners: f.owners ?? (f.owner ? [f.owner] : [])
    };
}
export function selectedLabels(f: StaffFilters) {
    return f.labels ?? (f.label ? [f.label] : []);
}
export function toggleLabel(f: StaffFilters, id: string): StaffFilters {
    const labels = selectedLabels(f);
    return {
        ...f,
        label: undefined,
        labels: labels.includes(id) ? labels.filter((l) => l !== id) : [...labels, id]
    };
}
export const imageScan = z.object({
    ids: z.array(libraryId).min(1).max(20),
    after: libraryId.optional(),
    archived: z.boolean()
});
export const libraryPage = z.object({
    filters: staffFilters,
    cursor: z.object({ id: libraryId, value: z.union([z.string(), z.number()]) }).optional(),
    limit: z.number().int().min(1).max(100)
});
export type LibraryPage = z.infer<typeof libraryPage>;
export const labelColours = ['green', 'amber', 'blue', 'purple', 'red', 'grey'] as const;
/** A new label's colour, changed later in Manage labels. */
export const defaultLabelColour = labelColours[0];
const title = z.string().trim().min(1).max(80);
export const saveDefinition = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('view'),
        name: title,
        filters: staffFilters,
        shared: z.boolean(),
        smart: z.boolean().optional()
    }),
    z.object({ kind: z.literal('collection'), name: title, parent: libraryId.optional() }),
    z.object({ kind: z.literal('label'), name: title, colour: z.enum(labelColours) })
]);
export type Definition = z.infer<typeof saveDefinition> & { id: string; creator: string };
export const libraryEdit = z.discriminatedUnion('action', [
    z.object({ action: z.literal('create'), item: saveDefinition }),
    z.object({ action: z.literal('remove'), id: libraryId }),
    z.object({
        action: z.literal('rename'),
        id: libraryId,
        name: title,
        colour: z.enum(labelColours).optional()
    }),
    z.object({ action: z.literal('note'), id: libraryId, note: z.string().trim().max(3000) })
]);
export const bulkAction = z.discriminatedUnion('type', [
    z
        .object({
            type: z.literal('metadata'),
            field: z.enum(['description', 'authorOrganisation', 'tags']),
            value: z.string().trim().max(3000)
        })
        .refine(
            (a) => a.field !== 'authorOrganisation' || (a.value.length > 0 && a.value.length <= 200)
        ),
    z.object({ type: z.literal('undo'), operation: z.uuid() }),
    z.object({ type: z.literal('archive') }),
    z.object({ type: z.literal('restore') }),
    z.object({
        type: z.literal('access'),
        email: z.email().max(254).toLowerCase(),
        role: z.enum(['editor', 'viewer'])
    }),
    z.object({ type: z.literal('collection'), id: libraryId, remove: z.boolean() }),
    z.object({
        type: z.literal('label'),
        ids: z.array(libraryId).min(1).max(100),
        remove: z.boolean()
    })
]);
export type BulkAction = z.infer<typeof bulkAction>;
export const batch = z.object({
    ids: z.array(libraryId).min(1).max(100),
    action: bulkAction,
    operation: z.uuid(),
    preview: z.boolean()
});
export type Batch = z.infer<typeof batch>;
export type ProjectRow = {
    id: string;
    name: string;
    authorOrganisation: string;
    owners: string[];
    visibility: string;
    publication: 'published' | 'changes' | 'draft';
    updatedAt: number;
    createdAt: number;
    archived: boolean;
};
export type SearchHit = {
    stage: string;
    version: 'draft' | 'published';
    commitId: string;
    slideId: string;
    title: string;
    snippet: string;
    editable: boolean;
    imageText?: boolean;
};
export type StaffRow = ProjectRow & { hits?: SearchHit[]; labels: string[]; collections: string[] };
export type BatchResult = { id: string; name: string; reason?: string };
