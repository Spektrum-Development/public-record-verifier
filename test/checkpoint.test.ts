import { describe, expect, it } from 'vitest';
import {
  buildCheckpoint,
  checkpointHash,
  checkpointProblem,
  coversRange,
  type CheckpointBody,
} from '../src/checkpoint.js';
import { GENESIS_PREVIOUS, SPEC_VERSION, type Entry } from '../src/entry.js';
import { sha256Hex } from '../src/hash.js';
import { merkleRoot } from '../src/merkle.js';
import { buildChain } from './support/chain.js';

const DAY = '2026-09-24T00:00:00.000Z';

describe('buildCheckpoint', () => {
  it('closes the range from genesis, naming its head and the Merkle root of its entry hashes', () => {
    const entries = buildChain(5);
    const checkpoint = buildCheckpoint(null, entries, DAY);
    expect(checkpoint).toMatchObject({
      spec: SPEC_VERSION,
      from: 1,
      to: 5,
      day: DAY,
      previous: null,
      head: entries[4]?.hash,
      root: merkleRoot(entries.map((entry) => entry.hash)),
    });
    expect(checkpoint.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(checkpointProblem(checkpoint, null)).toBeNull();
  });

  it('continues from the checkpoint before, and closes an empty day over no entries', () => {
    const first = buildChain(3);
    const one = buildCheckpoint(null, first, DAY);
    const quiet = buildCheckpoint(one, [], '2026-09-25T00:00:00.000Z');
    expect(quiet).toMatchObject({ from: 4, to: 3, previous: one.hash, head: one.head });
    expect(checkpointProblem(quiet, one)).toBeNull();
    const later = buildChain(2, {}, first[2] ?? null);
    const three = buildCheckpoint(quiet, later, '2026-09-26T00:00:00.000Z');
    expect(three).toMatchObject({ from: 4, to: 5, previous: quiet.hash, head: later[1]?.hash });
  });

  it('refuses entries that do not start where the range starts or are not contiguous', () => {
    const entries = buildChain(5);
    expect(() => buildCheckpoint(null, entries.slice(1), DAY)).toThrow(RangeError);
    expect(() => buildCheckpoint(null, [entries[0], entries[2]] as Entry[], DAY)).toThrow(
      RangeError,
    );
    expect(() => buildCheckpoint(null, entries, '2026-09-24T10:00:00.000Z')).toThrow(TypeError);
  });
});

describe('checkpointProblem', () => {
  const entries = buildChain(4);
  const one = buildCheckpoint(null, entries.slice(0, 2), DAY);
  const two = buildCheckpoint(one, entries.slice(2), '2026-09-25T00:00:00.000Z');

  it('accepts a well-formed checkpoint that follows its predecessor', () => {
    expect(checkpointProblem(two, one)).toBeNull();
  });

  it('names a range gap, a broken link, a wrong hash, and a foreign property', () => {
    expect(checkpointProblem({ ...two, from: 4 }, one)).toMatch(/range/);
    expect(checkpointProblem({ ...two, previous: sha256Hex('x') }, one)).toMatch(/previous/);
    expect(checkpointProblem({ ...two, root: sha256Hex('x') }, one)).toMatch(/hash/);
    expect(checkpointProblem({ ...two, note: 'injected' }, one)).toMatch(/properties/);
    expect(checkpointProblem(null, one)).toMatch(/plain object/);
    expect(checkpointProblem({ ...one, previous: GENESIS_PREVIOUS }, null)).toMatch(/previous/);
  });

  it('refuses an empty range whose head does not carry forward, and a day no later than the last', () => {
    const quiet = buildCheckpoint(two, [], '2026-09-26T00:00:00.000Z');
    expect(checkpointProblem(quiet, two)).toBeNull();
    const reissued = (changes: Partial<CheckpointBody>) => {
      const body: CheckpointBody = {
        spec: quiet.spec,
        from: quiet.from,
        to: quiet.to,
        day: quiet.day,
        previous: quiet.previous,
        head: quiet.head,
        root: quiet.root,
        ...changes,
      };
      return { ...body, hash: checkpointHash(body) };
    };
    expect(checkpointProblem(reissued({ head: sha256Hex('forged') }), two)).toMatch(/head/);
    expect(checkpointProblem(reissued({ day: '2026-09-25T00:00:00.000Z' }), two)).toMatch(/day/);
  });

  it('checks the root and head against the entries when they are at hand', () => {
    expect(coversRange(two, entries.slice(2))).toBeNull();
    expect(coversRange(two, entries.slice(1, 3))).toMatch(/range/);
    const tampered = [entries[2], { ...entries[3], payload: sha256Hex('x') }] as Entry[];
    expect(coversRange(two, tampered)).toMatch(/root|head/);
  });
});
