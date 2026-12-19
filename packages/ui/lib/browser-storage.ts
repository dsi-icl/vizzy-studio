// Isolate versioned records from clients that still expect raw strings or JSON.
// Migrations are indexed by their source version and run on first access.
const migrations = [(_key: string, legacy: string) => legacy];
const prefix = 'vizzy:browser:';
function decode(key: string, record: string | null, legacy: string | null) {
    const tag = record === null ? null : /^v(\d+):/.exec(record);
    if (record !== null && !tag) return null;
    let version = tag ? Number(tag[1]) : 0;
    if (version > migrations.length) return null;
    let value = record === null ? legacy : record.slice(tag![0].length);
    if (value === null) return null;
    while (version < migrations.length) value = migrations[version++](key, value);
    return value;
}
export function browserStorage(
    kind: 'localStorage' | 'sessionStorage',
    access: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = () => window[kind]
) {
    function write(key: string, value: string | null) {
        try {
            const storage = access();
            const record = storage.getItem(prefix + key);
            if (record !== null && decode(key, record, null) === null) return;
            if (value === null) {
                storage.removeItem(key);
                storage.removeItem(prefix + key);
            } else storage.setItem(prefix + key, 'v' + migrations.length + ':' + value);
        } catch {
            /* Storage can be disabled or full. */
        }
    }
    return {
        getItem(key: string) {
            try {
                const storage = access();
                const record = storage.getItem(prefix + key);
                const value = decode(key, record, record === null ? storage.getItem(key) : null);
                if (value !== null && record !== 'v' + migrations.length + ':' + value)
                    write(key, value);
                return value;
            } catch {
                return null;
            }
        },
        setItem: write,
        removeItem: (key: string) => write(key, null)
    };
}
/**
 * What this browser keeps for itself: device choices, open files and the signed-out theme. A
 * person's preferences live on their account instead (decision 105).
 */
export const browserState = browserStorage('localStorage');
export const tabState = browserStorage('sessionStorage');
