import { bindStorage } from './index.js';

// Local, serial simulation for trusted developer code only.
export function createSimulation({
    backend,
    functions = {},
    tasks = {},
    wall = 'preview',
    checkpoint
}) {
    let state = {},
        records = [],
        started = false,
        revision = 0;
    const operations = new Map();
    let serial = 0;
    const results = Object.create(null);
    const copy = (value) => JSON.parse(JSON.stringify(value ?? null));
    if (checkpoint) {
        ({ state, records, started, revision, serial } = copy(checkpoint));
        Object.assign(results, checkpoint.tasks);
        for (const [task, operation] of checkpoint.operations) operations.set(task, operation);
    }
    let pending = Promise.resolve();
    function enqueue(run) {
        const next = pending.then(run);
        pending = next.catch(() => {});
        return next;
    }
    function apply({ result, changes }) {
        const next = records.slice();
        const output = copy(result);
        for (const change of changes) {
            const { scope, name, key, expected, value, remove } = change;
            const index = next.findIndex(
                (r) => r.scope === scope && r.name === name && r.key === key
            );
            if ((next[index]?.version ?? null) !== expected) throw Error('Invalid record version');
            if (index >= 0) next.splice(index, 1);
            if (!remove)
                next.push({ scope, name, key, version: String(++revision), value: copy(value) });
        }
        records = next;
        return output;
    }
    return {
        tick: (event = {}) =>
            enqueue(async () => {
                const output = await bindStorage(backend, true)(
                    copy(state),
                    {
                        commands: [],
                        now: Date.now(),
                        transitions: [],
                        feeds: {},
                        ...copy(event),
                        type: started ? 'tick' : 'start',
                        wall
                    },
                    copy(records)
                );
                state = apply(output);
                started = true;
                return copy(state?.public);
            }),
        task: (name) =>
            enqueue(async () => {
                if (!Object.hasOwn(tasks, name)) throw Error('Unknown task');
                if (!operations.has(name)) operations.set(name, 'local-' + ++serial);
                const output = await bindStorage(tasks[name], false)(
                    { task: name, run: 'preview:task:' + name, operation: operations.get(name) },
                    copy(results[name]),
                    copy(records.filter((r) => r.scope === 'project'))
                );
                const value = apply(output);
                const pending = value && typeof value === 'object' && 'continueWith' in value;
                results[name] = pending ? value.continueWith : value;
                if (!pending) operations.delete(name);
                return copy(results[name]);
            }),
        call: (name, input) =>
            enqueue(async () => {
                if (!Object.hasOwn(functions, name)) throw Error('Unknown function');
                return copy(await functions[name](copy(input), copy(state), copy(results)));
            }),
        publicState: () => copy(state?.public),
        checkpoint: () =>
            copy({
                state,
                records,
                started,
                revision,
                serial,
                tasks: results,
                operations: [...operations]
            }),
        snapshot: () => copy({ state, records, tasks: results })
    };
}
