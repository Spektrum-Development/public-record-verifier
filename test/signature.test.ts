import { describe, expect, it } from 'vitest';
import { buildCheckpoint } from '../src/checkpoint.js';
import {
  checkpointSignatureProblem,
  checkpointStatement,
  keyForDay,
  keyHistory,
  keyRecordProblem,
  verifyStatement,
  type KeyRecord,
  type Rotation,
} from '../src/signature.js';
import { buildChain } from './support/chain.js';
import { rotate, signCheckpoint, signed, testKey } from './support/keys.js';

const DAY_1 = '2026-09-24T00:00:00.000Z';
const DAY_2 = '2026-09-25T00:00:00.000Z';
const DAY_3 = '2026-09-26T00:00:00.000Z';

const chain = buildChain(4);
const first = buildCheckpoint(null, chain.slice(0, 2), DAY_1);
const second = buildCheckpoint(first, chain.slice(2, 3), DAY_2);
const third = buildCheckpoint(second, chain.slice(3), DAY_3);

describe('checkpoint signatures', () => {
  it('names a key by the digest of its public key, and verifies what it signed', () => {
    const key = testKey(DAY_1);
    expect(key.record.keyId).toMatch(/^[0-9a-f]{64}$/);
    expect(keyRecordProblem(key.record)).toBeNull();
    const statement = checkpointStatement(first.hash);
    expect(verifyStatement(key.record, statement, signed(key, statement))).toBe(true);
    expect(
      verifyStatement(key.record, checkpointStatement(second.hash), signed(key, statement)),
    ).toBe(false);
    expect(verifyStatement(key.record, statement, 'not base64 at all!')).toBe(false);
  });

  it('refuses a key record whose id is not the digest of its key', () => {
    const key = testKey(DAY_1);
    expect(keyRecordProblem({ ...key.record, keyId: '0'.repeat(64) })).toMatch(/keyId/);
    expect(keyRecordProblem({ ...key.record, algorithm: 'RS256' })).toMatch(/algorithm/);
  });

  it('accepts a checkpoint signed by the key valid on its day, and nothing else', () => {
    const key = testKey(DAY_1);
    const history = keyHistory([key.record], []);
    if (!history.ok) {
      throw new Error(history.problem);
    }
    expect(checkpointSignatureProblem(signCheckpoint(key, first), first, history.keys)).toBeNull();
    // A signature over another checkpoint, or claimed for one it does not name
    expect(checkpointSignatureProblem(signCheckpoint(key, second), first, history.keys)).toMatch(
      /names/,
    );
    const forged = {
      ...signCheckpoint(key, first),
      signature: signCheckpoint(key, second).signature,
    };
    expect(checkpointSignatureProblem(forged, first, history.keys)).toMatch(/does not verify/);
    // A key nobody published
    const stranger = testKey(DAY_1);
    expect(
      checkpointSignatureProblem(signCheckpoint(stranger, first), first, history.keys),
    ).toMatch(/not in the key history/);
  });

  it('keeps entries signed before and after a rotation valid, and refuses a retired key afterwards', () => {
    const old = testKey(DAY_1);
    const next = testKey(DAY_2);
    const history = keyHistory([old.record, next.record], [rotate(old, next)]);
    if (!history.ok) {
      throw new Error(history.problem);
    }
    expect(keyForDay(history.keys, DAY_1)?.keyId).toBe(old.record.keyId);
    expect(keyForDay(history.keys, DAY_3)?.keyId).toBe(next.record.keyId);
    expect(checkpointSignatureProblem(signCheckpoint(old, first), first, history.keys)).toBeNull();
    expect(checkpointSignatureProblem(signCheckpoint(next, third), third, history.keys)).toBeNull();
    expect(checkpointSignatureProblem(signCheckpoint(old, third), third, history.keys)).toMatch(
      /retired|not the key/,
    );
    // Nor may a new key sign a day before it took over
    expect(checkpointSignatureProblem(signCheckpoint(next, first), first, history.keys)).toMatch(
      /not the key/,
    );
  });

  it('refuses a rotation without both signatures, and a key no rotation leads to', () => {
    const old = testKey(DAY_1);
    const next = testKey(DAY_2);
    const rotation = rotate(old, next);
    const unsignedByOld = {
      ...rotation,
      signatures: { ...rotation.signatures, from: rotation.signatures.to },
    };
    expect(keyHistory([old.record, next.record], [unsignedByOld])).toMatchObject({
      ok: false,
      problem: expect.stringMatching(/rotation/),
    });
    const noOldSignature = { ...rotation, signatures: { to: rotation.signatures.to, from: '' } };
    expect(keyHistory([old.record, next.record], [noOldSignature])).toMatchObject({ ok: false });
    // A second key published with no rotation to it: two first keys
    expect(keyHistory([old.record, next.record], [])).toMatchObject({
      ok: false,
      problem: expect.stringMatching(/first key/),
    });
  });

  it('refuses a rotation whose day does not match the new key, or goes back in time', () => {
    const old = testKey(DAY_2);
    const next = testKey(DAY_1);
    expect(keyHistory([old.record, next.record], [rotate(old, next)])).toMatchObject({
      ok: false,
      problem: expect.stringMatching(/later/),
    });
  });

  it('reports a key or rotation that is not an object instead of failing on it', () => {
    const key = testKey(DAY_1);
    expect(keyHistory([null as unknown as KeyRecord], [])).toMatchObject({ ok: false });
    expect(keyHistory([key.record], [null as unknown as Rotation])).toMatchObject({
      ok: false,
      problem: expect.stringMatching(/rotation/),
    });
  });

  it('anchors the history on a key trusted from elsewhere when one is given', () => {
    const key = testKey(DAY_1);
    expect(keyHistory([key.record], [], key.record.keyId)).toMatchObject({ ok: true });
    expect(keyHistory([key.record], [], 'f'.repeat(64))).toMatchObject({
      ok: false,
      problem: expect.stringMatching(/trusted/),
    });
  });
});
