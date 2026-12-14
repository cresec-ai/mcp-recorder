/**
 * Why `verify --bundle PATH` could not open PATH, in words that point at the
 * right fix. Every stat failure used to read "does not exist", which sends
 * someone whose bundle is right there — but unreadable — looking for a typo.
 */
export declare function bundleAccessError(path: string, cause: unknown): string;
