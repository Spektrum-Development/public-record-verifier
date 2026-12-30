import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalize } from '../src/canonical.js';
import { verifyChain } from '../src/chain.js';
import { normaliseTimestamp } from '../src/formats.js';
import { sha256Hex } from '../src/hash.js';
import { auditPath, merkleRoot, verifyAuditPath } from '../src/merkle.js';
import { buildChain } from './support/chain.js';

/** The same value with its objects' keys in a random order, at every depth. */
const reordered = (value: unknown): fc.Arbitrary<unknown> => {
  if (Array.isArray(value)) {
    return fc.tuple(...value.map(reordered));
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    return fc
      .shuffledSubarray(entries, { minLength: entries.length })
      .chain((shuffled) =>
        fc
          .tuple(...shuffled.map(([, inner]) => reordered(inner)))
          .map((inners) => Object.fromEntries(shuffled.map(([key], at) => [key, inners[at]]))),
      );
  }
  return fc.constant(value);
};

// What JSON.parse makes of a value is the reference: it folds -0 into 0 as the canonical form does
const parsed = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** A digest with its first character changed: a rotation would leave the all-zero genesis link as it is. */
const flipped = (digest: string): string =>
  `${digest.startsWith('0') ? '1' : '0'}${digest.slice(1)}`;

describe('canonical form, for any JSON value', () => {
  it('reads back as the same value, ignores key order and is its own fixed point', () => {
    fc.assert(
      fc.property(
        fc.jsonValue().chain((value) => fc.tuple(fc.constant(value), reordered(value))),
        ([value, shuffled]) => {
          const canonical = canonicalize(value);
          expect(JSON.parse(canonical)).toEqual(parsed(value));
          expect(canonicalize(shuffled)).toBe(canonical);
          expect(canonicalize(JSON.parse(canonical))).toBe(canonical);
        },
      ),
    );
  });
});

describe('timestamps, for any date the record can name', () => {
  const inRange = fc.date({
    min: new Date('0001-01-01T00:00:00Z'),
    max: new Date('9999-12-31T23:59:59Z'),
    noInvalidDate: true,
  });

  it('normalises the ISO form and the Unix seconds of a date to the same millisecond form', () => {
    fc.assert(
      fc.property(inRange, (date) => {
        const iso = date.toISOString();
        expect(normaliseTimestamp(iso)).toBe(iso);
        expect(normaliseTimestamp(normaliseTimestamp(iso))).toBe(iso);
        const seconds = Math.floor(date.getTime() / 1000);
        expect(normaliseTimestamp(seconds)).toBe(new Date(seconds * 1000).toISOString());
      }),
    );
  });
});

describe('the Merkle tree, for any range', () => {
  const leavesAndIndex = fc
    .array(fc.string(), { minLength: 1, maxLength: 80 })
    .map((values) => values.map(sha256Hex))
    .chain((leaves) => fc.tuple(fc.constant(leaves), fc.nat({ max: leaves.length - 1 })));

  it('proves every leaf under the root, and no other leaf under the same path', () => {
    fc.assert(
      fc.property(leavesAndIndex, ([leaves, index]) => {
        const root = merkleRoot(leaves);
        const path = auditPath(leaves, index);
        const leaf = leaves[index] as string;
        expect(verifyAuditPath(leaf, index, leaves.length, path, root)).toBe(true);
        expect(verifyAuditPath(sha256Hex(`${leaf}x`), index, leaves.length, path, root)).toBe(
          false,
        );
      }),
    );
  });
});

describe('the chain, for any length and any single change', () => {
  const chainAndChange = fc
    .integer({ min: 1, max: 60 })
    .chain((length) =>
      fc.tuple(
        fc.constant(length),
        fc.nat({ max: length - 1 }),
        fc.constantFrom('payload', 'hash', 'previous' as const),
      ),
    );

  it('verifies whole, and names the changed entry when one byte of it changes', () => {
    fc.assert(
      fc.property(chainAndChange, ([length, position, field]) => {
        const entries = buildChain(length);
        expect(verifyChain(entries)).toMatchObject({ ok: true });
        const target = entries[position] as (typeof entries)[number];
        const changed = entries.map((entry, at) =>
          at === position ? { ...target, [field]: flipped(target[field]) } : entry,
        );
        expect(verifyChain(changed)).toMatchObject({ ok: false, sequence: target.sequence });
      }),
    );
  });
});
