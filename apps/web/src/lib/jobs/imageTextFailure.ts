// Short reasons for the Processing page. Only these fixed phrases reach the job and the UI;
// the server log keeps the full error with the asset ID. Paths and stacks never leave the log.
const reasons = [
    [/^Missing asset ID$/, 'The job names no asset'],
    [/^Image unavailable$/, 'Original image unavailable'],
    [/^Unsupported image$/, 'Unsupported image file'],
    [
        /^(?:Invalid image size|Invalid asset metadata|Incomplete asset|Asset exceeded declared length)$/,
        'Original image incomplete or changed'
    ],
    [/^Image recognition timed out$/, 'Recognition timed out'],
    [/^Image recognition worker exited$/, 'Recognition worker stopped'],
    [
        /library-ocr|tesseract|traineddata|WebAssembly|wasm|Cannot find (?:module|package)|ERR_MODULE_NOT_FOUND/i,
        'OCR engine unavailable'
    ],
    [
        /unsupported image format|corrupt|premature end|bad seek|vips|pngload|jpegload/i,
        'Image could not be decoded'
    ],
    [/^Mongo/, 'Database unavailable']
] as const;
export const imageTextUnknown = 'Image text failed. Check the server log for this job.';
const known = new Set<string>(reasons.map(([, reason]) => reason));

export function imageTextFailure(error: unknown) {
    const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
    const codeText = typeof code === 'string' || typeof code === 'number' ? String(code) : '';
    const text =
        error instanceof Error ? `${error.name}: ${error.message} ${codeText}` : String(error);
    const message = error instanceof Error ? error.message : text;
    for (const [pattern, reason] of reasons)
        if (pattern.test(message) || pattern.test(text)) return reason;
    return imageTextUnknown;
}

// Stored reasons are shown as they are. Anything else, including older free text, is not.
export function imageTextDetail(stored: string) {
    return known.has(stored) ? stored : imageTextUnknown;
}
