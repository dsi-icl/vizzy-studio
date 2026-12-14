import { Button } from '@repo/ui/components/button';
import { useState } from 'react';

import { workspace } from '~/lib/workspaceClient';

export function WorkspaceDebug({
    id,
    artifact,
    path
}: {
    id: string;
    artifact: string;
    path: string;
}) {
    const [sample, setSample] = useState(
        JSON.stringify({ input: {}, state: null, records: [], tasks: {} }, null, 2)
    );
    const [result, setResult] = useState('');
    const [busy, setBusy] = useState(false);
    async function run() {
        setBusy(true);
        setResult('');
        try {
            const response = await workspace(id, 'debug', 'POST', {
                artifact,
                path,
                sample: JSON.parse(sample)
            });
            setResult(JSON.stringify(response, null, 2));
        } catch (e) {
            setResult(e instanceof SyntaxError ? 'Check the JSON sample.' : (e as Error).message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <section aria-label="Test server entry" className="space-y-2 rounded border p-3 text-sm">
            <h3 className="font-medium">Test {path}</h3>
            <p>
                Runs once in a fresh guest. Supply an event or function input, previous state, mock
                records and task results. Proposed writes are returned without saving.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
                <label>
                    Sample JSON
                    <textarea
                        className="block w-full rounded border bg-background p-2 font-mono text-xs"
                        rows={10}
                        value={sample}
                        onChange={(e) => setSample(e.target.value)}
                        spellCheck={false}
                    />
                </label>
                <div>
                    Output and console
                    <pre
                        aria-live="polite"
                        className="max-h-72 overflow-auto rounded bg-muted p-2 text-xs break-all whitespace-pre-wrap"
                    >
                        {result || 'Run a test to inspect this build.'}
                    </pre>
                </div>
            </div>
            <Button disabled={busy} onClick={() => void run()}>
                {busy ? 'Running…' : 'Run test'}
            </Button>
        </section>
    );
}
