export function librarySuggestions(
    uploads: { id: string; name: string }[],
    current: Record<string, string>
) {
    const candidates = new Map<string, string | null>();
    for (const { name, id } of uploads) {
        if (!name.includes('__') || !/^[-a-zA-Z0-9_]+[.][a-zA-Z0-9]+$/.test(name)) continue;
        const path = 'library/' + name.slice(0, name.lastIndexOf('.')).replaceAll('__', '/');
        if (
            path.length > 160 ||
            path.endsWith('/') ||
            path.includes('//') ||
            Object.hasOwn(current, path)
        )
            continue;
        candidates.set(path, candidates.has(path) ? null : id);
    }
    return Array.from(candidates).filter((item): item is [string, string] => item[1] !== null);
}
