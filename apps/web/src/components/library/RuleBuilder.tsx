import { XIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';

import { ruleFields, type ProjectFilters } from '~/lib/projectLibrary';
type Rule = NonNullable<ProjectFilters['rules']>[number];
export function RuleBuilder({
    filters: { rules = [], anyRule },
    update
}: {
    filters: ProjectFilters;
    update: (patch: ProjectFilters) => void;
}) {
    function change(index: number, patch: Partial<Rule>) {
        update({ rules: rules.map((r, i) => (index === i ? { ...r, ...patch } : r)) });
    }
    const field = 'rounded-md border px-2 py-1.5 bg-background';
    return (
        <div className="col-span-full space-y-2 border-t border-dashed pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    variant="outline"
                    size="xs"
                    disabled={rules.length >= 10}
                    onClick={() => update({ rules: [...rules, { field: 'name', value: '' }] })}
                >
                    + Add rule
                </Button>
                {rules.length > 1 && (
                    <select
                        className={field}
                        aria-label="Match conditions"
                        value={anyRule ? 'any' : 'all'}
                        onChange={(e) => update({ anyRule: e.target.value === 'any' })}
                    >
                        <option value="all">All rules (AND)</option>
                        <option value="any">Any rule (OR)</option>
                    </select>
                )}
            </div>
            {rules.map((r, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                    <select
                        className={field}
                        aria-label="Rule field"
                        value={r.field}
                        onChange={(e) => change(i, { field: e.target.value as Rule['field'] })}
                    >
                        {ruleFields.map((k, j) => (
                            <option key={k} value={k}>
                                {
                                    [
                                        'Project',
                                        'Description',
                                        'Organisation',
                                        'Tag',
                                        'Collaborator'
                                    ][j]
                                }
                            </option>
                        ))}
                    </select>
                    <select
                        className={field}
                        aria-label="Comparison"
                        value={r.exclude ? 'exclude' : 'include'}
                        onChange={(e) => change(i, { exclude: e.target.value === 'exclude' })}
                    >
                        <option value="include">contains</option>
                        <option value="exclude">does not contain</option>
                    </select>
                    <input
                        aria-label="Rule value"
                        className={field + ' min-w-24 grow'}
                        maxLength={200}
                        value={r.value}
                        onChange={(e) => change(i, { value: e.target.value })}
                    />
                    <button
                        aria-label="Remove rule"
                        onClick={() => update({ rules: rules.filter((_, j) => i !== j) })}
                    >
                        <XIcon size={16} />
                    </button>
                </div>
            ))}
        </div>
    );
}
