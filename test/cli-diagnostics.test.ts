/**
 * What the CLI says when the answer is "nothing", or "cannot read that".
 *
 *  - `query` with zero matches explains that matching is exact, instead of
 *    a bare "0 matches" that reads as "this never happened";
 *  - replaying an empty store says "no events" instead of a green
 *    "chain intact, 0 events";
 *  - `verify --bundle` tells a missing path from an unreadable one;
 *  - the reference receiver prints where its operator token is, never the
 *    token itself.
 */
import type { ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { GENESIS_HASH, makeRecord, sha256Ref } from '../src/chain/hash.js';
import { Signer } from '../src/chain/keys.js';
import { zeroMatchHint } from '../src/query/hint.js';
import { renderTimelineHtml } from '../src/replay/render.js';
import { SCHEMA } from '../src/schema/events.js';
import type { ToolCallEvent } from '../src/schema/events.js';
import { openStore } from '../src/store/index.js';
import type { VerifyResult } from '../src/types.js';
import { bundleAccessError } from '../src/verify/access.js';
import { spawnTsx } from './helpers/tsx.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) {
    try {
      cleanups.pop()!();
    } catch {
      /* best-effort teardown */
    }
  }
});

function tmpDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function collect(stream: Readable | null): () => string {
  let text = '';
  stream?.setEncoding('utf8');
  stream?.on('data', (chunk: string) => {
    text += chunk;
  });
  return () => text;
}

function spawnScript(script: string, args: string[]): ChildProcess {
  const child = spawnTsx([script, ...args], {
    cwd: ROOT,
    env: { ...process.env, MCP_RECORDER_DISABLE: undefined, MCP_RECORDER_DATA_DIR: undefined },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  cleanups.push(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  return child;
}

async function runCli(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const child = spawnScript('src/cli.ts', args);
  const stdout = collect(child.stdout);
  const stderr = collect(child.stderr);
  child.stdin?.end();
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  return { code, stdout: stdout(), stderr: stderr() };
}

const SESSION = 'dddddddd-0000-4000-8000-000000000000';

/** A jsonl store with one tool call whose only argument is `url`, hashed as recorded. */
async function seedOneCall(dataDir: string, url: string): Promise<void> {
  await Signer.load(dataDir);
  const event: ToolCallEvent = {
    schema: SCHEMA,
    event_id: '00000000-0000-4000-8000-00000000d001',
    session_id: SESSION,
    timestamp: '2026-01-01T00:00:00.000Z',
    kind: 'tool_call',
    identity: { fingerprint: sha256Ref('diagnostics-identity') },
    server: { name: 'fetch', command: 'node fetch.js', transport: 'stdio' },
    attributes: {},
    tool: 'get_page',
    request_id: 1,
    args: { url: { redacted: true, ref: sha256Ref(url), len: url.length } },
    result_hash: sha256Ref('result'),
    result: { text: { redacted: true, ref: sha256Ref('result'), len: 6 } },
    is_error: false,
    duration_ms: 1,
  };
  const store = openStore({ dataDir, backend: 'jsonl' });
  try {
    store.append([makeRecord({ seq: 0, hash: GENESIS_HASH }, event)]);
  } finally {
    store.close();
  }
}

/* -------------------------------- query -------------------------------- */

describe('query: zero matches explain exact matching', () => {
  const URL = 'https://intranet.example.test/wiki/runbook';

  it('the hint names exact matching, and turns a Claude Code tool name into the recorded one', () => {
    const plain = zeroMatchHint('intranet.example.test').join('\n');
    expect(plain).toMatch(/EXACT/);
    expect(plain).toMatch(/sha256 of each whole value/);
    expect(plain).toMatch(/mcp-recorder sessions --tools/);
    // A needle may be a secret someone is checking for; the hint never repeats it.
    expect(plain).not.toContain('intranet.example.test');

    const mcp = zeroMatchHint('mcp__fetch__get_page').join('\n');
    expect(mcp).toMatch(/'get_page' on server 'fetch'/);
    expect(mcp).toContain('mcp-recorder query get_page');
  });

  it('a fragment finds nothing and says why on stderr; the whole value finds the call', async () => {
    const dataDir = tmpDir('mcp-rec-query-hint-');
    await seedOneCall(dataDir, URL);

    const fragment = await runCli(['query', 'intranet.example.test', '--data-dir', dataDir, '--store', 'jsonl']);
    expect(fragment.code).toBe(0);
    expect(fragment.stdout).toContain('0 matches across 0 sessions');
    expect(fragment.stderr).toMatch(/no event matched\. query compares EXACT values/);
    expect(fragment.stdout).not.toMatch(/EXACT/); // stdout keeps its shape

    // --json stays parseable: the hint goes to stderr only.
    const json = await runCli(['query', 'intranet.example.test', '--data-dir', dataDir, '--store', 'jsonl', '--json']);
    expect(json.code).toBe(0);
    expect((JSON.parse(json.stdout) as { matches: unknown[] }).matches).toEqual([]);
    expect(json.stderr).toMatch(/EXACT/);

    const whole = await runCli(['query', URL, '--data-dir', dataDir, '--store', 'jsonl']);
    expect(whole.code).toBe(0);
    expect(whole.stdout).toContain('1 matches across 1 sessions');
    expect(whole.stderr).not.toMatch(/EXACT/); // no hint when something matched
  }, 120_000);
});

/* -------------------------------- replay ------------------------------- */

describe('replay of an empty store', () => {
  const PASSING: VerifyResult = { ok: true, checked_events: 0, head: { seq: 0, hash: GENESIS_HASH }, problems: [] };

  it('says "no events" where a green "chain intact, 0 events" used to be', () => {
    const dir = tmpDir('mcp-rec-replay-empty-');
    const store = openStore({ dataDir: dir, backend: 'jsonl' });
    try {
      const html = renderTimelineHtml(store, { verify: PASSING });
      expect(html).toContain('id="no-events"');
      expect(html).toMatch(/no events: the store above holds no recorded events/);
      expect(html).not.toContain('chain intact');
      // A failing verify is still shown: "empty" never hides "broken".
      const failing = renderTimelineHtml(store, {
        verify: { ...PASSING, ok: false, problems: [{ type: 'hash_mismatch', seq: 1, detail: 'x' }] },
      });
      expect(failing).toContain('id="no-events"');
      expect(failing).toContain('class="banner bad"');
    } finally {
      store.close();
    }
  });

  it('a store with events gets no such warning', async () => {
    const dir = tmpDir('mcp-rec-replay-one-');
    await seedOneCall(dir, 'https://a.example.test/');
    const store = openStore({ dataDir: dir, backend: 'jsonl' });
    try {
      const html = renderTimelineHtml(store, { verify: { ...PASSING, checked_events: 1 } });
      expect(html).not.toContain('id="no-events"');
      expect(html).toContain('chain intact');
    } finally {
      store.close();
    }
  });

  it('ui --out on an empty data dir warns on stderr, and still writes the page', async () => {
    const dataDir = tmpDir('mcp-rec-ui-empty-');
    const out = join(dataDir, 'replay.html');
    const run = await runCli(['ui', '--data-dir', dataDir, '--store', 'jsonl', '--out', out, '--allow-unsigned']);
    expect(run.code, run.stderr).toBe(0);
    expect(run.stderr).toMatch(/warning: no events: .* holds no recorded events/);
    expect(readFileSync(out, 'utf8')).toContain('id="no-events"');
  }, 120_000);
});

/* ------------------------------ verify --bundle ------------------------- */

describe('verify --bundle: why a path could not be opened', () => {
  it('names each stat failure distinctly', () => {
    const fail = (code: string): string => bundleAccessError('/b', Object.assign(new Error(`${code}: boom`), { code }));
    expect(fail('ENOENT')).toBe('--bundle /b does not exist');
    expect(fail('EACCES')).toMatch(/permission denied \(EACCES\)/);
    expect(fail('EPERM')).toMatch(/permission denied \(EPERM\)/);
    expect(fail('ENOTDIR')).toMatch(/is a file \(ENOTDIR\)/);
    expect(fail('ELOOP')).toMatch(/symlink loop \(ELOOP\)/);
    expect(fail('ENAMETOOLONG')).toMatch(/too long/);
    expect(fail('EIO')).toBe('--bundle /b cannot be read (EIO): EIO: boom');
    for (const code of ['EACCES', 'ENOTDIR', 'ELOOP', 'EIO']) expect(fail(code)).not.toMatch(/does not exist/);
  });

  it('a missing bundle still says "does not exist"', async () => {
    const dir = tmpDir('mcp-rec-bundle-missing-');
    const run = await runCli(['verify', '--bundle', join(dir, 'nope')]);
    expect(run.code).toBe(2);
    expect(run.stderr).toMatch(/does not exist/);
  }, 120_000);

  it.skipIf(process.platform === 'win32')('a path through a file says ENOTDIR, not "does not exist"', async () => {
    const dir = tmpDir('mcp-rec-bundle-notdir-');
    writeFileSync(join(dir, 'file'), 'x');
    const run = await runCli(['verify', '--bundle', join(dir, 'file', 'bundle')]);
    expect(run.code).toBe(2);
    expect(run.stderr).toMatch(/ENOTDIR/);
    expect(run.stderr).not.toMatch(/does not exist/);
  }, 120_000);

  // Root reads through any mode bits, so there is nothing to deny it.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a bundle behind an unreadable directory says permission denied',
    async () => {
      const dir = tmpDir('mcp-rec-bundle-eacces-');
      const locked = join(dir, 'locked');
      mkdirSync(join(locked, 'bundle'), { recursive: true });
      chmodSync(locked, 0o000);
      cleanups.push(() => chmodSync(locked, 0o700)); // runs before the rm
      const run = await runCli(['verify', '--bundle', join(locked, 'bundle')]);
      expect(run.code).toBe(2);
      expect(run.stderr).toMatch(/permission denied \(EACCES\)/);
      expect(run.stderr).not.toMatch(/does not exist/);
    },
    120_000,
  );
});

/* ------------------------------ receiver -------------------------------- */

describe('reference receiver banner', () => {
  it('prints the operator token file path, never the token', async () => {
    const dataDir = tmpDir('mcp-rec-receiver-banner-');
    const child = spawnScript('receiver/main.ts', ['serve', '--port', '0', '--host', '127.0.0.1', '--data-dir', dataDir]);
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);
    const deadline = Date.now() + 60_000;
    while (!stdout().includes('  operator ') && Date.now() < deadline && child.exitCode === null) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const banner = stdout();
    expect(banner, stderr()).toContain('  operator ');

    const tokenFile = join(dataDir, 'operator-token.txt');
    expect(existsSync(tokenFile)).toBe(true);
    const token = readFileSync(tokenFile, 'utf8').trim();
    expect(token.length).toBeGreaterThan(16);
    expect(banner).toContain(tokenFile);
    expect(banner).not.toContain(token);
    expect(banner).not.toMatch(/Bearer [A-Za-z0-9_-]{16,}/);
  }, 90_000);
});
