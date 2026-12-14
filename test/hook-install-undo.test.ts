/**
 * `hook install`: where it writes when not told, and an `--undo` that puts
 * the settings file back byte for byte with nothing left beside it.
 *
 * The default used to be `.claude/settings.json`, a file most projects
 * commit; install and every undo that changed the file left a
 * `settings*.json.bak-<timestamp>` next to it (untracked, one `git add .`
 * from a commit), and undo left `"hooks": {}` in a file that never had a
 * `hooks` key.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { spawnTsxSync } from './helpers/tsx.js';
import { planHookUndo, renderSettings } from '../src/hook/install.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANAGED = ['PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'SessionEnd', 'Stop'];

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function project(): { dir: string; dataDir: string; claude: string; local: string; shared: string } {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-hook-undo-'));
  dirs.push(dir);
  const claude = join(dir, '.claude');
  return { dir, dataDir: join(dir, 'data'), claude, local: join(claude, 'settings.local.json'), shared: join(claude, 'settings.json') };
}

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** `mcp-recorder hook install <args>` with `cwd` as the project. */
function hookInstall(cwd: string, args: string[]): Run {
  const r = spawnTsxSync([join(ROOT, 'src', 'cli.ts'), 'hook', 'install', ...args], {
    cwd,
    encoding: 'utf8',
    input: '',
    timeout: 60_000,
    env: { ...process.env, MCP_RECORDER_DISABLE: undefined, MCP_RECORDER_DATA_DIR: undefined } as NodeJS.ProcessEnv,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

interface Report {
  settings: string;
  backup: string | null;
  added: string[];
  alreadyInstalled: string[];
  removed: string[];
  restored?: string;
  legacy_settings?: boolean;
}

function report(r: Run): Report {
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as Report;
}

/** Everything under `dir`, recursively, as sorted relative paths. */
function tree(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return (readdirSync(dir, { recursive: true }) as string[]).map((p) => p.split('\\').join('/')).sort();
}

describe('hook install: the default target', () => {
  it('writes .claude/settings.local.json and leaves a committed .claude/settings.json byte-for-byte alone', () => {
    const p = project();
    mkdirSync(p.claude);
    const shared = Buffer.from('{\n  "permissions": { "allow": ["Bash(npm test)"] }\n}\n');
    writeFileSync(p.shared, shared);

    const r = report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));
    expect(r.settings).toBe(p.local);
    expect(r.legacy_settings).toBeUndefined();
    expect([...r.added].sort()).toEqual(MANAGED);
    expect(readFileSync(p.shared).equals(shared)).toBe(true);
    const hooks = (JSON.parse(readFileSync(p.local, 'utf8')) as { hooks: Record<string, unknown> }).hooks;
    expect(Object.keys(hooks).sort()).toEqual(MANAGED);
    // Nothing else appeared in the project: the undo record is in the data dir.
    expect(tree(p.claude)).toEqual(['settings.json', 'settings.local.json']);
    expect(r.backup).not.toBeNull();
    expect(r.backup!.startsWith(join(p.dataDir, 'hook-install'))).toBe(true);
  });

  it('an install made before the new default is updated in place in .claude/settings.json, never duplicated', () => {
    const p = project();
    mkdirSync(p.claude);
    const original = Buffer.from('{\n  "permissions": {}\n}\n');
    writeFileSync(p.shared, original);
    report(hookInstall(p.dir, ['--settings', p.shared, '--data-dir', p.dataDir, '--json']));

    const again = report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));
    expect(again.settings).toBe(p.shared);
    expect(again.legacy_settings).toBe(true);
    expect(again.added).toEqual([]);
    expect([...again.alreadyInstalled].sort()).toEqual(MANAGED);
    expect(existsSync(p.local)).toBe(false); // no second hook of ours
    const human = hookInstall(p.dir, ['--data-dir', p.dataDir]);
    expect(human.stdout).toContain('an earlier install put the hook in this file');

    // ...and a bare --undo finds it there too, and restores it exactly.
    const undo = report(hookInstall(p.dir, ['--undo', '--json']));
    expect(undo.settings).toBe(p.shared);
    expect(undo.restored).toBe('original');
    expect(readFileSync(p.shared).equals(original)).toBe(true);
  });
});

describe('hook install --undo: byte for byte, nothing left behind', () => {
  it('restores the original bytes exactly — CRLF, odd spacing, no final newline, no hooks key — and removes its record', () => {
    const p = project();
    mkdirSync(p.claude);
    // Formatting JSON.stringify would never produce, so a re-serialise cannot pass by luck.
    const original = Buffer.from('{"permissions":{"allow":["mcp__x__y",  "Bash(ls)"]},\r\n   "model": "opus"}');
    writeFileSync(p.local, original);

    const install = report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));
    expect(install.settings).toBe(p.local);
    expect(readFileSync(p.local).equals(original)).toBe(false);
    expect(tree(p.claude)).toEqual(['settings.local.json']); // no .bak beside it

    const undo = report(hookInstall(p.dir, ['--undo', '--json']));
    expect([...undo.removed].sort()).toEqual(MANAGED);
    expect(undo.restored).toBe('original');
    expect(readFileSync(p.local).equals(original)).toBe(true);
    expect(tree(p.claude)).toEqual(['settings.local.json']);
    expect(existsSync(join(p.dataDir, 'hook-install'))).toBe(false); // the record went with it
  });

  it('a file install created is deleted again, and so is the .claude/ directory it created', () => {
    const p = project();
    report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));
    expect(existsSync(p.local)).toBe(true);

    const undo = report(hookInstall(p.dir, ['--undo', '--data-dir', p.dataDir, '--json']));
    expect(undo.restored).toBe('deleted');
    expect(existsSync(p.claude)).toBe(false);
    expect(tree(p.dir).filter((f) => !f.startsWith('data'))).toEqual([]);
  });

  it('stays byte-exact across a re-install with other arguments', () => {
    const p = project();
    mkdirSync(p.claude);
    const original = Buffer.from('{\n\t"env": {"A": "1"}\n}\n');
    writeFileSync(p.local, original);
    report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));
    const second = report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--all-tools', '--json']));
    expect([...second.added].sort()).toEqual(MANAGED); // the stale command was replaced

    const undo = report(hookInstall(p.dir, ['--undo', '--data-dir', p.dataDir, '--json']));
    expect(undo.restored).toBe('original');
    expect(readFileSync(p.local).equals(original)).toBe(true);
  });

  it('after the file was edited, takes out only its own entries, keeps the edit, and leaves no "hooks": {}', () => {
    const p = project();
    mkdirSync(p.claude);
    writeFileSync(p.local, JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }, null, 2) + '\n');
    report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));

    // Claude Code adds a permission rule while the hook is installed.
    const edited = JSON.parse(readFileSync(p.local, 'utf8')) as { permissions: { allow: string[] } };
    edited.permissions.allow.push('mcp__notes__read_note');
    writeFileSync(p.local, JSON.stringify(edited, null, 2) + '\n');

    const undo = report(hookInstall(p.dir, ['--undo', '--json']));
    expect(undo.restored).toBe('entries');
    expect([...undo.removed].sort()).toEqual(MANAGED);
    expect(readFileSync(p.local, 'utf8')).toBe(
      JSON.stringify({ permissions: { allow: ['Bash(ls)', 'mcp__notes__read_note'] } }, null, 2) + '\n',
    );
    expect(tree(p.claude)).toEqual(['settings.local.json']);
    expect(existsSync(join(p.dataDir, 'hook-install'))).toBe(false);
  });

  it('keeps an empty hooks object the file already had', () => {
    const p = project();
    mkdirSync(p.claude);
    writeFileSync(p.local, JSON.stringify({ hooks: {}, a: 1 }, null, 2) + '\n');
    report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));
    const edited = JSON.parse(readFileSync(p.local, 'utf8')) as Record<string, unknown>;
    edited.b = 2;
    writeFileSync(p.local, JSON.stringify(edited, null, 2) + '\n');

    report(hookInstall(p.dir, ['--undo', '--data-dir', p.dataDir, '--json']));
    expect(JSON.parse(readFileSync(p.local, 'utf8'))).toEqual({ hooks: {}, a: 1, b: 2 });
  });

  it('a dry run of undo changes nothing and keeps the record', () => {
    const p = project();
    mkdirSync(p.claude);
    writeFileSync(p.local, '{}\n');
    report(hookInstall(p.dir, ['--data-dir', p.dataDir, '--json']));
    const installed = readFileSync(p.local);
    const dry = report(hookInstall(p.dir, ['--undo', '--dry-run', '--json']));
    expect(dry.restored).toBe('original');
    expect(readFileSync(p.local).equals(installed)).toBe(true);
    expect(tree(join(p.dataDir, 'hook-install'))).toHaveLength(1);
  });

  it('refuses to install, writing nothing, when the undo record cannot be kept', () => {
    const p = project();
    mkdirSync(p.claude);
    writeFileSync(p.local, '{}\n');
    const blocker = join(p.dir, 'not-a-dir');
    writeFileSync(blocker, 'x'); // a data dir path that is a file
    const r = hookInstall(p.dir, ['--data-dir', blocker, '--json']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('nothing was written');
    expect(readFileSync(p.local, 'utf8')).toBe('{}\n');
  });
});

describe('hook install internals', () => {
  it('renderSettings keeps indentation, line endings, BOM and the (missing) final newline', () => {
    const value = { a: [1, 2], b: { c: true } };
    expect(renderSettings(value, '{\n\t"x": 1\n}\n')).toBe('{\n\t"a": [\n\t\t1,\n\t\t2\n\t],\n\t"b": {\n\t\t"c": true\n\t}\n}\n');
    expect(renderSettings({ a: 1 }, '{\r\n    "x": 1\r\n}')).toBe('{\r\n    "a": 1\r\n}');
    expect(renderSettings({ a: 1 }, '\ufeff{\n  "x": 1\n}\n')).toBe('\ufeff{\n  "a": 1\n}\n');
    expect(renderSettings({ a: 1 }, undefined)).toBe('{\n  "a": 1\n}\n');
  });

  it('planHookUndo drops a hooks object it emptied, unless told the file had one', () => {
    const command = '"/usr/bin/node" "/opt/x/node_modules/@cresec/mcp-recorder/dist/cli.js" hook --data-dir "/d"';
    const root = { a: 1, hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } };
    expect(planHookUndo(root, { command }).root).toEqual({ a: 1 });
    expect(planHookUndo(root, { command, keepEmptyHooks: true }).root).toEqual({ a: 1, hooks: {} });
    // Someone else's hook keeps the key.
    const shared = { hooks: { Stop: [{ hooks: [{ type: 'command', command }, { type: 'command', command: 'echo hi' }] }] } };
    expect(planHookUndo(shared, { command }).root).toEqual({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } });
  });
});
