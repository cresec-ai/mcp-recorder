/**
 * Why `verify --bundle PATH` could not open PATH, in words that point at the
 * right fix. Every stat failure used to read "does not exist", which sends
 * someone whose bundle is right there — but unreadable — looking for a typo.
 */
export function bundleAccessError(path, cause) {
    const code = typeof cause === 'object' && cause !== null ? cause.code : undefined;
    switch (code) {
        case 'ENOENT':
            return `--bundle ${path} does not exist`;
        case 'EACCES':
        case 'EPERM':
            return `--bundle ${path}: permission denied (${code}): it, or a directory above it, is not readable by this user`;
        case 'ENOTDIR':
            return `--bundle ${path}: a part of the path that should be a directory is a file (ENOTDIR)`;
        case 'ELOOP':
            return `--bundle ${path}: too many symbolic links, or a symlink loop (ELOOP)`;
        case 'ENAMETOOLONG':
            return `--bundle ${path}: the path is too long (ENAMETOOLONG)`;
        default: {
            const msg = cause instanceof Error ? cause.message : String(cause);
            return `--bundle ${path} cannot be read${typeof code === 'string' ? ` (${code})` : ''}: ${msg}`;
        }
    }
}
//# sourceMappingURL=access.js.map