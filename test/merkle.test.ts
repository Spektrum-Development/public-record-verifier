import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/hash.js';
import { auditPath, merkleRoot, verifyAuditPath } from '../src/merkle.js';

const leaves = (count: number): string[] =>
  Array.from({ length: count }, (unused, index) => sha256Hex(`entry ${index + 1}`));

const hashLeaf = (leaf: string): string =>
  createHash('sha256')
    .update(Buffer.concat([Buffer.from([0]), Buffer.from(leaf, 'hex')]))
    .digest('hex');
const hashNode = (left: string, right: string): string =>
  createHash('sha256')
    .update(Buffer.concat([Buffer.from([1]), Buffer.from(left, 'hex'), Buffer.from(right, 'hex')]))
    .digest('hex');

describe('merkleRoot (RFC 6962)', () => {
  it('is the hash of nothing for an empty range, and a domain-separated leaf hash for one entry', () => {
    expect(merkleRoot([])).toBe(sha256Hex(''));
    const [only] = leaves(1);
    expect(merkleRoot(leaves(1))).toBe(hashLeaf(only ?? ''));
  });

  it('splits at the largest power of two below the size, as the RFC prescribes', () => {
    const [one, two, three] = leaves(3);
    if (one === undefined || two === undefined || three === undefined) {
      throw new Error('three leaves expected');
    }
    expect(merkleRoot([one, two])).toBe(hashNode(hashLeaf(one), hashLeaf(two)));
    expect(merkleRoot([one, two, three])).toBe(
      hashNode(hashNode(hashLeaf(one), hashLeaf(two)), hashLeaf(three)),
    );
  });

  it('changes when any leaf or the order changes', () => {
    const [one, two, three] = leaves(3);
    expect(merkleRoot([one ?? '', two ?? '', three ?? ''])).not.toBe(
      merkleRoot([two ?? '', one ?? '', three ?? '']),
    );
  });
});

describe('auditPath and verifyAuditPath', () => {
  it('prove every leaf of every size up to twenty, with a path no longer than the tree is deep', () => {
    for (let size = 1; size <= 20; size += 1) {
      const range = leaves(size);
      const root = merkleRoot(range);
      for (let index = 0; index < size; index += 1) {
        const path = auditPath(range, index);
        expect(path.length).toBeLessThanOrEqual(Math.ceil(Math.log2(size)) + 1);
        expect(verifyAuditPath(range[index] ?? '', index, size, path, root)).toBe(true);
      }
    }
  });

  it('reject a different leaf, a different position, a shortened path and a different root', () => {
    const range = leaves(7);
    const root = merkleRoot(range);
    const path = auditPath(range, 4);
    expect(verifyAuditPath(sha256Hex('other'), 4, 7, path, root)).toBe(false);
    expect(verifyAuditPath(range[4] ?? '', 3, 7, path, root)).toBe(false);
    expect(verifyAuditPath(range[4] ?? '', 4, 7, path.slice(1), root)).toBe(false);
    expect(verifyAuditPath(range[4] ?? '', 4, 7, path, sha256Hex('root'))).toBe(false);
  });

  it('cannot tell a claimed size apart on its own, which is why the checkpoint fixes the size', () => {
    // The path hides the right-most subtree, so size 8 verifies with the path for size 7;
    // a receipt takes the size from the checkpoint, whose hash covers it
    const range = leaves(7);
    const path = auditPath(range, 4);
    expect(verifyAuditPath(range[4] ?? '', 4, 8, path, merkleRoot(range))).toBe(true);
    expect(verifyAuditPath(range[4] ?? '', 4, 7, path, merkleRoot(leaves(8)))).toBe(false);
  });

  it('refuse a position outside the range', () => {
    expect(() => auditPath(leaves(3), 3)).toThrow(RangeError);
    expect(verifyAuditPath(sha256Hex('x'), 0, 0, [], merkleRoot([]))).toBe(false);
  });
});
