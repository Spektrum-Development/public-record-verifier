import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCheckpoint } from '../src/checkpoint.js';
import { run } from '../src/cli.js';
import { buildChain } from './support/chain.js';
import { signCheckpoint, testKey } from './support/keys.js';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** A one-day export on disk, as the record writes it and a reviewer downloads it. */
function exportFolder(signedBy = testKey('2026-09-24T00:00:00.000Z')) {
  const root = mkdtempSync(join(tmpdir(), 'dbc-export-'));
  folders.push(root);
  const entries = buildChain(3);
  const checkpoint = buildCheckpoint(null, entries, '2026-09-24T00:00:00.000Z');
  const files: Record<string, string> = {
    '2026-09-24/entries.ndjson': entries.map((entry) => JSON.stringify(entry)).join('\n'),
    '2026-09-24/checkpoint.json': JSON.stringify(checkpoint),
    '2026-09-24/signature.json': JSON.stringify(signCheckpoint(signedBy, checkpoint)),
    [`keys/${signedBy.record.keyId}.json`]: JSON.stringify(signedBy.record),
  };
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  }
  return { root, key: signedBy };
}

const capture = () => {
  const lines: string[] = [];
  return { lines, write: (text: string) => lines.push(text) };
};

describe('verify-record', () => {
  it('passes a sound export on disk, and says the first key was trusted as published', async () => {
    const { root } = exportFolder();
    const out = capture();
    expect(await run([root], out.write)).toBe(0);
    expect(out.lines.join('\n')).toMatch(/3 entries over 1 checkpoints, 1 of them signed/);
    expect(out.lines.join('\n')).toMatch(/trusted as published/);
  });

  it('anchors on a trusted key, answers JSON, and fails when the trusted key is not the first', async () => {
    const { root, key } = exportFolder();
    const out = capture();
    expect(await run(['--json', '--trust', key.record.keyId, root], out.write)).toBe(0);
    expect(JSON.parse(out.lines[0] ?? '')).toMatchObject({ ok: true, firstKeyAnchored: true });
    const refused = capture();
    expect(await run(['--trust', 'a'.repeat(64), root], refused.write)).toBe(1);
    expect(refused.lines.join('\n')).toMatch(/does NOT verify: keys/);
  });

  it('explains itself when asked or misused', async () => {
    const out = capture();
    expect(await run([], out.write)).toBe(2);
    expect(await run(['--trust'], out.write)).toBe(2);
    // An empty or malformed id is a mistake in the command, not a record that fails
    expect(await run(['--trust', '', '.'], out.write)).toBe(2);
    expect(await run(['--trust', 'not-a-key-id', '.'], out.write)).toBe(2);
    expect(await run(['--help'], out.write)).toBe(0);
    expect(out.lines.at(-1)).toMatch(/^Usage: verify-record/);
  });
});
