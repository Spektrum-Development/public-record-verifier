import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadExport } from '../src/download.js';

const BASE = 'https://record.example/exports/';
const KEY = `keys/${'a'.repeat(64)}.json`;
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});
const target = () => {
  const folder = mkdtempSync(join(tmpdir(), 'record-download-'));
  folders.push(folder);
  return folder;
};
const site = (pages: Record<string, string>) => (address: string) => {
  const body = pages[address.slice(BASE.length)];
  return Promise.resolve(new Response(body ?? '', { status: body === undefined ? 404 : 200 }));
};
const links = (...names: string[]) => names.map((name) => `<a href="${name}">x</a>`).join('');

describe('download-record', () => {
  it('copies every day and key as the export names them, with or without a closing slash', async () => {
    const pages = {
      '': links('./2026-09-24/', './keys/', '../', '/elsewhere/'),
      '2026-09-24/': links('./entries.ndjson', './checkpoint.json', './timestamp-digicert.json'),
      'keys/': links(`./${'a'.repeat(64)}.json`),
      '2026-09-24/entries.ndjson': 'entries',
      '2026-09-24/checkpoint.json': 'checkpoint',
      '2026-09-24/timestamp-digicert.json': 'stamp',
      [KEY]: 'key',
    };
    const folder = target();
    const files = await downloadExport(BASE.slice(0, -1), folder, site(pages));
    expect(files).toEqual([
      '2026-09-24/checkpoint.json',
      '2026-09-24/entries.ndjson',
      '2026-09-24/timestamp-digicert.json',
      KEY,
    ]);
    expect(readFileSync(join(folder, KEY), 'utf8')).toBe('key');
  });

  it('never writes a name the export does not use', async () => {
    const pages = {
      '': links('2026-09-24/', '../../etc/'),
      '2026-09-24/': links('checkpoint.json', '../../outside.json', 'notes.html', '%2e%2e/x.json'),
      '2026-09-24/checkpoint.json': 'checkpoint',
    };
    const folder = target();
    expect(await downloadExport(BASE, folder, site(pages))).toEqual(['2026-09-24/checkpoint.json']);
    expect(readdirSync(folder)).toEqual(['2026-09-24']);
  });

  it('fails when a file cannot be read or nothing is listed', async () => {
    const pages = { '': links('2026-09-24/'), '2026-09-24/': links('entries.ndjson') };
    await expect(downloadExport(BASE, target(), site(pages))).rejects.toThrow('answered 404');
    await expect(downloadExport(BASE, target(), site({ '': 'nothing' }))).rejects.toThrow(
      'lists no export',
    );
  });
});
