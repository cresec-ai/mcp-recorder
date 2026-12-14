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
export declare const HOOK_SNAPSHOT_DIR = "hook-install";
/** The state `--undo` returns the file to. */
export type OriginalSettings = {
    existed: false;
} | {
    existed: true;
    bytes_b64: string;
};
export interface HookSettingsSnapshot {
    version: 1;
    /** Absolute path of the settings file this describes. */
    settings: string;
    /** What the file was before this tool first wrote it; null when that is no
     *  longer known (the file already held a hook of ours, from an install this
     *  record did not see). */
    original: OriginalSettings | null;
    /** The topmost directory install created for the file, removed again on
     *  undo when it is empty; null when every directory already existed. */
    created_dir: string | null;
    /** Whether the original had a `hooks` key, so undo keeps an empty one;
     *  null when unknown. */
    had_hooks_key: boolean | null;
    /** sha256 (hex) of the bytes install last wrote to the settings file. */
    written_sha256: string;
}
/** Where the snapshot for `settingsPath` lives inside `dataDir`. */
export declare function hookSnapshotPath(dataDir: string, settingsPath: string): string;
/** The snapshot at `path` if it is readable, well-formed and about
 *  `settingsPath`; undefined otherwise (a damaged record only costs undo its
 *  byte-exactness, never its ability to remove the entries). */
export declare function readHookSnapshot(path: string, settingsPath: string): HookSettingsSnapshot | undefined;
/** Write bytes atomically: a temp file in the same directory, then rename. */
export declare function atomicWriteBytes(path: string, bytes: Uint8Array | string, mode?: number): void;
export declare function writeHookSnapshot(path: string, snapshot: HookSettingsSnapshot): void;
export declare function removeHookSnapshot(path: string): void;
export declare function originalBytes(original: {
    existed: true;
    bytes_b64: string;
}): Buffer;
/** The topmost directory `mkdir -p dirname(file)` would create, or null. */
export declare function firstMissingDir(file: string): string | null;
/** Remove the directories install created for `file`, deepest first, each
 *  only if it is empty, stopping at `createdDir`. */
export declare function removeCreatedDirs(file: string, createdDir: string): void;
