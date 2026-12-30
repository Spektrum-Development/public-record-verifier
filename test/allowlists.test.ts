import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALLOWLISTS } from '../src/allowlists.js';
import type { PlainFormat } from '../src/commit.js';

/** The section 6.2 table of SPEC.md, read as the reviewer will read it. */
function specAllowlists(): Record<string, Record<string, PlainFormat>> {
  const spec = readFileSync(new URL('../SPEC.md', import.meta.url), 'utf8');
  const table = spec.slice(
    spec.indexOf('| Item type'),
    spec.indexOf('Everything else is committed'),
  );
  const lists: Record<string, Record<string, PlainFormat>> = {};
  for (const row of table.split('\n').filter((line) => /^\| `/.test(line))) {
    const [, type, cells] = /^\| `([^`]+)` +\| (.*) \|$/.exec(row) ?? [];
    if (type === undefined || cells === undefined) {
      throw new Error(`unreadable row: ${row}`);
    }
    const fields: Record<string, PlainFormat> = {};
    for (const [, name, format] of cells.matchAll(
      /`([^`]+)`(?: \((timestamp|integer|digests)\))?/g,
    )) {
      if (name !== undefined) {
        fields[name] = (format as PlainFormat | undefined) ?? 'as-is';
      }
    }
    lists[type] = fields;
  }
  return lists;
}

describe('ALLOWLISTS', () => {
  it('matches the table in SPEC.md section 6.2 field for field', () => {
    const fromSpec = specAllowlists();
    expect(Object.keys(fromSpec).sort()).toEqual(Object.keys(ALLOWLISTS).sort());
    for (const [type, fields] of Object.entries(fromSpec)) {
      expect(ALLOWLISTS[type], type).toEqual(fields);
    }
  });
});
