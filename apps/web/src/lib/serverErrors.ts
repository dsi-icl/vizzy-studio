import { isNotFound, isRedirect } from '@tanstack/react-router';

/** Shown, with the reference, when the server reports an unexpected failure. */
export const SERVER_FAILURE = 'The server could not complete this request.';

/** The reference a server failure carries to the browser; the detail stays in the server log. */
export function serverErrorReference(error: unknown): string | null {
    const reference = (error as { reference?: unknown } | null)?.reference;
    return typeof reference === 'string' && /^[a-f0-9]{8}$/.test(reference) ? reference : null;
}

/**
 * What the browser receives for a server function that failed (PLT-41). Redirects and not-found
 * pass unchanged. A message Vizzy wrote for people (a plain `Error`) keeps its text; anything else
 * (a database, file system or library error, whose message and fields can carry paths, queries or
 * ids) becomes a generic message. Either way only the message, the HTTP status and a reference
 * cross: the server logs the full error under that reference.
 */
export function publicServerError(error: unknown, reference: string): unknown {
    if (isRedirect(error) || isNotFound(error)) return error;
    const plain =
        error instanceof Error &&
        Object.getPrototypeOf(error) === Error.prototype &&
        Object.keys(error).length === 0;
    const status = (error as { status?: unknown } | null)?.status;
    const shown = new Error(plain ? error.message : SERVER_FAILURE);
    // The serializer sends every own field: drop the stack and the engine's source location.
    for (const name of Object.getOwnPropertyNames(shown))
        if (name !== 'message') delete (shown as unknown as Record<string, unknown>)[name];
    return Object.assign(shown, {
        reference,
        ...(typeof status === 'number' && status >= 400 && status <= 599 ? { status } : {})
    });
}
