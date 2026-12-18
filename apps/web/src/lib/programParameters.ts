import type { ScreenProgram } from './types';
import { z } from './zod';
export const definitions = z
    .record(
        z
            .string()
            .regex(/^[A-Za-z][A-Za-z0-9_]*$/)
            .max(64),
        z
            .object({
                label: z.string().max(80).optional(),
                default: z.union([z.string().max(4096), z.number().finite(), z.boolean()]),
                min: z.number().optional(),
                max: z.number().optional()
            })
            .strict()
    )
    .refine((v) => Object.keys(v).length <= 64);
export type Definitions = z.infer<typeof definitions>;
export type Values = NonNullable<ScreenProgram['parameters']>;
export function valuesFor(schema: Definitions, input: Values = {}): Values {
    for (const key of Object.keys(input))
        if (!Object.hasOwn(schema, key)) throw Error('Unknown parameter ' + key);
    return Object.fromEntries(
        Object.entries(schema).map(([key, field]) => {
            const value = Object.hasOwn(input, key) ? input[key] : field.default;
            if (
                typeof value !== typeof field.default ||
                (typeof value === 'number' &&
                    (!Number.isFinite(value) ||
                        value < (field.min ?? -Infinity) ||
                        value > (field.max ?? Infinity)))
            )
                throw Error('Invalid value for ' + key);
            return [key, value];
        })
    );
}
