import { nextEntry, type Entry, type EntryFields } from '../../src/entry.js';
import { sha256Hex } from '../../src/hash.js';

/** `length` entries continuing from `head`, each with the given fields but a payload of its own. */
export function buildChain(
  length: number,
  fields: Partial<EntryFields> = {},
  head: Entry | null = null,
): Entry[] {
  const entries: Entry[] = [];
  let previous = head;
  for (let index = 1; index <= length; index += 1) {
    const sequence = (previous?.sequence ?? 0) + 1;
    previous = nextEntry(previous, {
      event: 'launch',
      identity: null,
      revision: null,
      sourceTime: null,
      recordTime: '2026-09-24T01:00:00.000Z',
      ...fields,
      payload: sha256Hex(`payload ${sequence}`),
    });
    entries.push(previous);
  }
  return entries;
}
