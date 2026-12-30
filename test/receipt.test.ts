import { describe, expect, it } from 'vitest';
import { buildCheckpoint } from '../src/checkpoint.js';
import { bodyOf, entryHash, type Entry } from '../src/entry.js';
import { sha256Hex } from '../src/hash.js';
import { issueReceipt, verifyReceipt } from '../src/receipt.js';
import { buildChain } from './support/chain.js';

describe('receipts', () => {
  const entries = buildChain(9, {
    event: 'item',
    identity: { source: 'decidim.proposal', id: '1', creationMarker: 'c' },
    revision: '1',
  });
  const first = buildCheckpoint(null, entries.slice(0, 4), '2026-09-24T00:00:00.000Z');
  const second = buildCheckpoint(first, entries.slice(4), '2026-09-25T00:00:00.000Z');

  it('prove that an entry exists under a checkpoint, and verify offline from the receipt alone', () => {
    const entry = entries[6] as Entry;
    const receipt = issueReceipt(
      entry,
      second,
      entries.slice(4).map((each) => each.hash),
    );
    expect(receipt).toMatchObject({ entry, checkpoint: second });
    expect(receipt.path.length).toBeGreaterThan(0);
    expect(verifyReceipt(JSON.parse(JSON.stringify(receipt)))).toEqual({ ok: true });
  });

  it('refuse an entry outside the checkpoint range', () => {
    expect(() =>
      issueReceipt(
        entries[0] as Entry,
        second,
        entries.slice(4).map((each) => each.hash),
      ),
    ).toThrow(RangeError);
  });

  it('fail when the entry, the path, the checkpoint or the range was tampered with', () => {
    const entry = entries[2] as Entry;
    const receipt = issueReceipt(
      entry,
      first,
      entries.slice(0, 4).map((each) => each.hash),
    );
    expect(
      verifyReceipt({ ...receipt, entry: { ...entry, payload: sha256Hex('x') } }),
    ).toMatchObject({
      ok: false,
      reason: 'entry',
    });
    expect(verifyReceipt({ ...receipt, path: receipt.path.slice(1) })).toMatchObject({
      ok: false,
      reason: 'path',
    });
    expect(
      verifyReceipt({ ...receipt, checkpoint: { ...first, root: sha256Hex('x') } }),
    ).toMatchObject({ ok: false, reason: 'checkpoint' });
    expect(verifyReceipt({ ...receipt, entry: entries[5] })).toMatchObject({
      ok: false,
      reason: 'range',
    });
    expect(verifyReceipt('not a receipt')).toMatchObject({ ok: false, reason: 'shape' });
    // An entry under a version the verifier does not implement fails as an entry, even under a valid checkpoint
    const foreign = { ...entry, spec: '9.9.9' };
    expect(
      verifyReceipt({ ...receipt, entry: { ...foreign, hash: entryHash(bodyOf(foreign)) } }),
    ).toMatchObject({
      ok: false,
      reason: 'entry',
    });
  });
});
