export function validWorkspacePath(path: string) {
    return !(
        !path ||
        path.length > 220 ||
        path
            .split('/')
            .some(
                (part) =>
                    !/^[-.a-zA-Z0-9_]+$/.test(part) ||
                    part.endsWith('.') ||
                    /^(\.git|\.gitmodules|\.gitattributes|\.env|node_modules|con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(
                        part
                    )
            )
    );
}
