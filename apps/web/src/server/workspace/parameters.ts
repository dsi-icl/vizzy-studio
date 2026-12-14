import { definitions, valuesFor } from '~/lib/programParameters';

import { WorkspaceError } from './store';

// Read a static TS literal only. Studio never executes source to discover controls.
export function parameters(source: string, path: string) {
    const prefix = /^\s*export\s+const\s+parameters\s*=/m.exec(source);
    if (!prefix) {
        if (/^\s*export\s+const\s+parameters\b/m.test(source))
            throw new WorkspaceError(
                path + ' needs export const parameters = { ... } as const;',
                422
            );
        return {};
    }
    const text = source.slice(prefix.index + prefix[0].length);
    const literal = /^\s*(\{[\s\S]*?\})\s*(?:as\s+const\s*;?|;)\s*$/m.exec(text);
    try {
        if (!literal) throw Error();
        const result = definitions.parse(Bun.JSON5.parse(literal[1]));
        valuesFor(result);
        return result;
    } catch {
        throw new WorkspaceError(
            path + ' needs a static parameters object with valid defaults and limits',
            422
        );
    }
}
