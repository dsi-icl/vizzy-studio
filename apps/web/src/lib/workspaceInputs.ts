import { createHash } from 'node:crypto';

import { z } from './zod';
export const inputCatalog = z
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
export const bindingDigest = (input: z.infer<typeof inputCatalog>[number]) =>
    createHash('sha256').update(JSON.stringify(input)).digest('hex');
export const inputKey = (id: string, name: string) => 'workspace-input.' + id + '.' + name;
