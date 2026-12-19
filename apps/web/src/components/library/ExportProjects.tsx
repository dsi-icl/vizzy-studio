import { Button } from '@repo/ui/components/button';
import { useState } from 'react';
import { toast } from 'sonner';

import type { StaffFilters } from '~/lib/projectLibrary';
import { $libraryExport, $libraryMatchingIds } from '~/server/projectLibrary.fns';

function cell(text: string) {
    const value = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + value.replaceAll('"', '""') + '"';
}
export function ExportProjects({
    filters,
    selected,
    all,
    disabled
}: {
    filters: StaffFilters;
    selected: Set<string>;
    all: boolean;
    disabled: boolean;
}) {
    const [working, setWorking] = useState(false);
    const selection = !!selected.size && !all;
    async function download() {
        setWorking(true);
        try {
            const ids = selection ? [...selected] : await $libraryMatchingIds({ data: filters });
            const csv = [
                '\uFEFFID,Project,Organisation,Description,Tags,Visibility,Updated (UTC)\r\n'
            ];
            for (let i = 0; i < ids.length; i += 100) {
                const rows = await $libraryExport({ data: ids.slice(i, i + 100) });
                for (const row of rows) csv.push(row.map(cell).join(',') + '\r\n');
            }
            const url = URL.createObjectURL(new Blob(csv, { type: 'text/csv;charset=utf-8' }));
            const link = document.createElement('a');
            link.href = url;
            link.download = 'vizzy-projects.csv';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch {
            toast.error('Could not export projects');
        } finally {
            setWorking(false);
        }
    }
    return (
        <Button
            size="sm"
            variant="outline"
            disabled={disabled || working}
            onClick={() => void download()}
        >
            {working ? 'Exporting…' : selection ? 'Export selected CSV' : 'Export CSV'}
        </Button>
    );
}
