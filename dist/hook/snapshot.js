/**
 * What `hook install --undo` needs to put a Claude Code settings file back
 * exactly as it was: the bytes the file held before this tool first changed
 * it (or the fact that there was no file), and a digest of the bytes this
 * tool last wrote there.
 *
 * It lives in the DATA DIR (`<data-dir>/hook-install/`), not next to the
 * settings file. A timestamped `settings*.json.bak-*` beside the settings
 * file is an untracked file inside the person's repository, one `git add .`
 * away from being committed — with this machine's absolute paths in it.
 *
 * Undo restores the original bytes only while the settings file still hashes
 * to what install wrote, i.e. nothing else has edited it since. Claude Code
 * itself adds permission rules to `.claude/settings.local.json`, so that is
 * not rare; when it happened, undo removes this tool's entries and keeps
 * everybody else's edits instead.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { sha256Hex } from '../chain/hash.js';
export const HOOK_SNAPSHOT_DIR = 'hook-install';
/** Where the snapshot for `settingsPath` lives inside `dataDir`. */
export function hookSnapshotPath(dataDir, settingsPath) {
    return join(resolve(dataDir), HOOK_SNAPSHOT_DIR, `${sha256Hex(resolve(settingsPath)).slice(0, 32)}.json`);
}
function isOriginal(v) {
    if (v === null)
        return true;
    if (typeof v !== 'object' || Array.isArray(v))
        return false;
    const o = v;
    return o.existed === false || (o.existed === true && typeof o.bytes_b64 === 'string');
}
/** The snapshot at `path` if it is readable, well-formed and about
 *  `settingsPath`; undefined otherwise (a damaged record only costs undo its
 *  byte-exactness, never its ability to remove the entries). */
export function readHookSnapshot(path, settingsPath) {
    let parsed;
    try {
        if (!existsSync(path))
            return undefined;
        parsed = JSON.parse(readFileSync(path, 'utf8'));
    }
    catch {
        return undefined;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
        return undefined;
    const s = parsed;
    if (s.version !== 1 ||
        s.settings !== resolve(settingsPath) ||
        !isOriginal(s.original) ||
        (s.created_dir !== null && typeof s.created_dir !== 'string') ||
        (s.had_hooks_key !== null && typeof s.had_hooks_key !== 'boolean') ||
        typeof s.written_sha256 !== 'string') {
        return undefined;
    }
    return parsed;
}
/** Write bytes atomically: a temp file in the same directory, then rename. */
export function atomicWriteBytes(path, bytes, mode) {
    const tmp = `${path}.tmp-${randomBytes(6).toString('hex')}`;
    writeFileSync(tmp, bytes, mode !== undefined ? { mode } : {});
    renameSync(tmp, path);
}
export function writeHookSnapshot(path, snapshot) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    // It holds the settings file's contents: owner-only, like the backup it replaces should have been.
    atomicWriteBytes(path, JSON.stringify(snapshot, null, 2) + '\n', 0o600);
}
export function removeHookSnapshot(path) {
    rmSync(path, { force: true });
    try {
        rmdirSync(dirname(path)); // only succeeds once the directory is empty
    }
    catch {
        /* other snapshots remain, or it is already gone */
    }
}
export function originalBytes(original) {
    return Buffer.from(original.bytes_b64, 'base64');
}
/** The topmost directory `mkdir -p dirname(file)` would create, or null. */
export function firstMissingDir(file) {
    let dir = dirname(resolve(file));
    let missing = null;
    while (!existsSync(dir)) {
        missing = dir;
        const parent = dirname(dir);
        if (parent === dir)
            break;
        dir = parent;
    }
    return missing;
}
/** Remove the directories install created for `file`, deepest first, each
 *  only if it is empty, stopping at `createdDir`. */
export function removeCreatedDirs(file, createdDir) {
    const top = resolve(createdDir);
    let dir = dirname(resolve(file));
    while (dir === top || dir.startsWith(top + sep)) {
        try {
            rmdirSync(dir);
        }
        catch {
            return; // not empty (something else lives there now), or already gone
        }
        if (dir === top)
            return;
        dir = dirname(dir);
    }
}
//# sourceMappingURL=snapshot.js.map