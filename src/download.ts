#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const USAGE = `Usage: download-record <address of the export> <folder>

Copies a public record's export into a folder, to be checked offline. The
address is the one whose page lists a folder for each day.`;

const DAY = String.raw`\d{4}-\d{2}-\d{2}`;
const FOLDER = new RegExp(`^(?:${DAY}|keys|rotations)/$`);
// The names SPEC.md 10.5 gives, and nothing else: a listing cannot make the command write elsewhere
const FILE = new RegExp(
  `^(?:${DAY}/(?:entries\\.ndjson|(?:checkpoint|signature|timestamp-[a-z0-9-]+)\\.json)|keys/[0-9a-f]{64}\\.json|rotations/${DAY}\\.json)$`,
);
/** Requests at once: quick for a year of days, light on the site. */
const AT_ONCE = 5;

type Fetch = (address: string) => Promise<Response>;

/** Fetches every file of the export and returns their names. Fails whole if any cannot be read. */
export async function downloadExport(
  address: string,
  folder: string,
  fetchPage: Fetch = fetch,
): Promise<string[]> {
  const base = address.endsWith('/') ? address : `${address}/`;
  const read = async (name: string): Promise<Response> => {
    const response = await fetchPage(`${base}${name}`);
    if (!response.ok) {
      throw new Error(`${base}${name} answered ${response.status}`);
    }
    return response;
  };
  const listed = async (name: string, wanted: RegExp): Promise<string[]> => {
    const page = await (await read(name)).text();
    const links = [...page.matchAll(/href="(?:\.\/)?([^"?#]+)"/g)].map(
      (link) => `${name}${link[1] ?? ''}`,
    );
    return [...new Set(links)].filter((link) => wanted.test(link));
  };
  const inTurns = async <Item, Result>(
    items: readonly Item[],
    work: (item: Item) => Promise<Result>,
  ): Promise<Result[]> => {
    const results: Result[] = [];
    for (let from = 0; from < items.length; from += AT_ONCE) {
      results.push(...(await Promise.all(items.slice(from, from + AT_ONCE).map(work))));
    }
    return results;
  };
  const folders = await listed('', FOLDER);
  const files = (await inTurns(folders, (name) => listed(name, FILE))).flat().sort();
  if (files.length === 0) {
    throw new Error(`${base} lists no export`);
  }
  await inTurns(files, async (name) => {
    const body = new Uint8Array(await (await read(name)).arrayBuffer());
    const path = join(folder, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  });
  return files;
}

if (import.meta.main) {
  const [address, folder, ...rest] = process.argv.slice(2);
  if (!address || !folder || rest.length > 0 || !/^https?:\/\//.test(address)) {
    console.log(USAGE);
    process.exitCode = 2;
  } else {
    try {
      const files = await downloadExport(address, folder);
      console.log(`${files.length} files copied to ${folder}.`);
    } catch (error) {
      console.error(`Not copied: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
