import { Collaborator, ProjectVisibility, StageLayout } from '@repo/db/schema';

import { z } from '~/lib/zod';

export const HttpUrlString = z
    .string()
    .refine((val) => !val || /^https?:\/\//i.test(val), 'Must be a valid HTTP or HTTPS URL');

export const CreateProjectInput = z.object({
    name: z.string().min(1, 'Name is required'),
    authorOrganisation: z.string().default(''),
    description: z.string().default(''),
    tags: z.array(z.string()).default([]),
    visibility: ProjectVisibility.default('private'),
    heroImages: z.array(z.string()).default([]),
    customControlUrl: HttpUrlString.optional(),
    customRenderUrl: HttpUrlString.optional(),
    customRenderCompat: z.boolean().default(false),
    customRenderProxy: z.boolean().default(false),
    collaborators: z.array(Collaborator).default([]),
    // Decision 104: a project starts from a wall format; there is no title-only project.
    layout: StageLayout
});
