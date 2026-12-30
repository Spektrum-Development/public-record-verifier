import { describe, expect, it } from 'vitest';
import { buildCheckpoint, type Checkpoint } from '../src/checkpoint.js';
import { nextEntry, type Entry, type Identity } from '../src/entry.js';
import { verifyExport, type ExportFiles } from '../src/export.js';
import { sha256Hex } from '../src/hash.js';
import { buildChain } from './support/chain.js';
import { rotate, signCheckpoint, testKey, type TestKey } from './support/keys.js';

const day = (date: string): string => `${date}T00:00:00.000Z`;
const ITEM: Identity = { source: 'decidim.proposal', id: '7', creationMarker: day('2026-09-01') };

/** An export as the record writes it: a folder per day, the keys and the rotations. */
function exportOf(
  days: { date: string; entries: Entry[] }[],
  {
    key,
    keys = key === undefined ? [] : [key],
    rotations = [],
    unsigned = [],
  }: {
    key?: TestKey;
    keys?: TestKey[];
    rotations?: ReturnType<typeof rotate>[];
    unsigned?: string[];
  } = {},
): { files: Map<string, string>; checkpoints: Checkpoint[] } {
  const files = new Map<string, string>();
  const checkpoints: Checkpoint[] = [];
  let previous: Checkpoint | null = null;
  for (const { date, entries } of days) {
    const checkpoint = buildCheckpoint(previous, entries, day(date));
    files.set(`${date}/entries.ndjson`, entries.map((entry) => JSON.stringify(entry)).join('\n'));
    files.set(`${date}/checkpoint.json`, JSON.stringify(checkpoint));
    const signer = [...keys].reverse().find((each) => each.record.from <= checkpoint.day);
    if (signer !== undefined && !unsigned.includes(date)) {
      files.set(`${date}/signature.json`, JSON.stringify(signCheckpoint(signer, checkpoint)));
    }
    checkpoints.push(checkpoint);
    previous = checkpoint;
  }
  for (const each of keys) {
    files.set(`keys/${each.record.keyId}.json`, JSON.stringify(each.record));
  }
  for (const rotation of rotations) {
    files.set(`rotations/${rotation.day.slice(0, 10)}.json`, JSON.stringify(rotation));
  }
  return { files, checkpoints };
}

const reader = (files: Map<string, string>): ExportFiles => ({
  names: () => [...files.keys()],
  read: (name) => files.get(name) ?? null,
});

const observed = (
  head: Entry | null,
  event: 'item' | 'redaction',
  identity: Identity = ITEM,
): Entry =>
  nextEntry(head, {
    event,
    identity,
    revision: '1',
    payload: sha256Hex(`${event} ${identity.id}`),
    sourceTime: null,
    recordTime: day('2026-09-24'),
  });

describe('verifyExport', () => {
  it('passes a signed export of several days, reporting what it checked', () => {
    const key = testKey(day('2026-09-24'));
    const chain = buildChain(5);
    const { files } = exportOf(
      [
        { date: '2026-09-24', entries: chain.slice(0, 2) },
        { date: '2026-09-25', entries: chain.slice(2) },
      ],
      { key },
    );
    const report = verifyExport(reader(files), { trustedKey: key.record.keyId });
    expect(report).toMatchObject({
      ok: true,
      entries: 5,
      keys: 1,
      firstKeyAnchored: true,
      failures: [],
    });
    expect(
      report.days.map((each) => [each.day.slice(0, 10), each.entries, each.signature]),
    ).toEqual([
      ['2026-09-24', 2, 'valid'],
      ['2026-09-25', 3, 'valid'],
    ]);
  });

  it('reports an erased item and passes, and fails a redaction of an item never observed', () => {
    const first = observed(null, 'item');
    const erased = observed(first, 'redaction');
    const report = verifyExport(
      reader(exportOf([{ date: '2026-09-24', entries: [first, erased] }]).files),
    );
    expect(report).toMatchObject({ ok: true, redacted: [{ sequence: 2, identity: ITEM }] });
    const stranger = observed(null, 'redaction', { ...ITEM, id: '99' });
    const bad = verifyExport(reader(exportOf([{ date: '2026-09-24', entries: [stranger] }]).files));
    expect(bad.ok).toBe(false);
    expect(bad.failures[0]).toMatchObject({ kind: 'redaction' });
  });

  it('fails a sequence gap and a gap between checkpoint ranges', () => {
    const chain = buildChain(4);
    const gap = exportOf([{ date: '2026-09-24', entries: chain.slice(0, 3) }]).files;
    // The entry in the middle is missing from what was published
    gap.set(
      '2026-09-24/entries.ndjson',
      [chain[0], chain[2]].map((entry) => JSON.stringify(entry)).join('\n'),
    );
    expect(verifyExport(reader(gap)).failures[0]).toMatchObject({ kind: 'sequence' });
    const { files } = exportOf([
      { date: '2026-09-24', entries: chain.slice(0, 2) },
      { date: '2026-09-25', entries: chain.slice(2) },
    ]);
    const second = JSON.parse(files.get('2026-09-25/checkpoint.json') ?? '') as Checkpoint;
    files.set('2026-09-25/checkpoint.json', JSON.stringify({ ...second, from: 4 }));
    expect(verifyExport(reader(files)).failures[0]).toMatchObject({
      kind: 'checkpoint',
      where: '2026-09-25',
    });
  });

  it('passes a calendar day with no checkpoint when the ranges are contiguous, and says which days', () => {
    const chain = buildChain(3);
    const report = verifyExport(
      reader(
        exportOf(
          [
            { date: '2026-09-24', entries: chain.slice(0, 1) },
            { date: '2026-09-27', entries: chain.slice(1) },
          ],
          { key: testKey(day('2026-09-24')) },
        ).files,
      ),
    );
    expect(report).toMatchObject({ ok: true, calendarGaps: ['2026-09-25', '2026-09-26'] });
  });

  it('fails an export whose earlier checkpoints are unsigned, even when its first key is trusted', () => {
    const key = testKey(day('2026-09-24'));
    const chain = buildChain(3);
    const days = [
      { date: '2026-09-24', entries: chain.slice(0, 1) },
      { date: '2026-09-25', entries: chain.slice(1, 2) },
      { date: '2026-09-26', entries: chain.slice(2) },
    ];
    // Every signature removed, the genuine key record kept: what a fabricated export would publish
    const stripped = exportOf(days, { key, unsigned: days.map((each) => each.date) });
    const report = verifyExport(reader(stripped.files), { trustedKey: key.record.keyId });
    expect(report.ok).toBe(false);
    expect(report.failures[0]).toMatchObject({ kind: 'signature', where: '2026-09-24' });
    // One earlier day left unsigned between signed ones fails too
    const gap = exportOf(days, { key, unsigned: ['2026-09-25'] });
    expect(verifyExport(reader(gap.files)).failures[0]).toMatchObject({
      kind: 'signature',
      where: '2026-09-25',
    });
  });

  it('reports a checkpoint still waiting for its signature, and fails one signed by a retired key', () => {
    const old = testKey(day('2026-09-24'));
    const next = testKey(day('2026-09-25'));
    const chain = buildChain(3);
    const days = [
      { date: '2026-09-24', entries: chain.slice(0, 1) },
      { date: '2026-09-25', entries: chain.slice(1, 2) },
      { date: '2026-09-26', entries: chain.slice(2) },
    ];
    const good = exportOf(days, {
      keys: [old, next],
      rotations: [rotate(old, next)],
      unsigned: ['2026-09-26'],
    });
    const report = verifyExport(reader(good.files));
    expect(report.ok).toBe(true);
    expect(report.days.map((each) => each.signature)).toEqual(['valid', 'valid', 'unsigned']);
    expect(report.firstKeyAnchored).toBe(false);
    const third = good.checkpoints[2] as Checkpoint;
    good.files.set('2026-09-26/signature.json', JSON.stringify(signCheckpoint(old, third)));
    expect(verifyExport(reader(good.files)).failures[0]).toMatchObject({
      kind: 'signature',
      where: '2026-09-26',
    });
  });

  it('fails a key history whose rotation the old key did not sign', () => {
    const old = testKey(day('2026-09-24'));
    const next = testKey(day('2026-09-25'));
    const rotation = rotate(old, next);
    const { files } = exportOf([{ date: '2026-09-24', entries: buildChain(1) }], {
      keys: [old, next],
      rotations: [
        { ...rotation, signatures: { from: rotation.signatures.to, to: rotation.signatures.to } },
      ],
    });
    expect(verifyExport(reader(files)).failures[0]).toMatchObject({ kind: 'keys' });
  });

  it('fails entries the checkpoint does not cover, and an export whose files do not parse', () => {
    const chain = buildChain(3);
    const { files } = exportOf([{ date: '2026-09-24', entries: chain }]);
    files.set(
      '2026-09-24/entries.ndjson',
      chain
        .slice(0, 2)
        .map((entry) => JSON.stringify(entry))
        .join('\n'),
    );
    expect(verifyExport(reader(files)).failures[0]).toMatchObject({ kind: 'range' });
    files.set('2026-09-24/checkpoint.json', '{not json');
    expect(verifyExport(reader(files)).failures[0]).toMatchObject({ kind: 'shape' });
  });
});
